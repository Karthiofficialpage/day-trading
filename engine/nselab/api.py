"""Local HTTP + WebSocket API for the web UI. Run: uv run uvicorn nselab.api:app --port 8765"""
from __future__ import annotations

import datetime as dt
import json
import shutil
import tempfile
from dataclasses import fields

import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import instruments, jobs, opening_lines
from .backtest import BacktestConfig, run_backtest
from .broker.sim import OrderError, SimBroker, estimate
from .config import RUNS_DIR
from .data import store
from .indicators import overlay
from .metrics import daily_table, drawdown_series, group_trades, json_records, json_safe
from .nse_calendar import HOLIDAYS, is_trading_day
from .replay import ReplaySession, _t, hub
from .sessions import TIMEFRAMES, resample, resample_daily
from .strategy import REGISTRY, make

app = FastAPI(title="NSE Strategy Lab engine")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def _bars_json(df: pd.DataFrame) -> list[dict]:
    return [{"time": _t(r.ts), "open": round(r.open, 2), "high": round(r.high, 2), "low": round(r.low, 2),
             "close": round(r.close, 2),
             "volume": int(r.volume)} for r in df.itertuples(index=False)]


def _line_json(ts: pd.Series, s: pd.Series) -> list[dict]:
    return [{"time": _t(t), "value": round(float(v), 2)} for t, v in zip(ts, s) if pd.notna(v)]


@app.on_event("startup")
def _auto_import():
    """Pick up new or changed CSV files dropped into data/ (runs in the background)."""
    from .data.csv_import import folder_files, import_folder
    if any(f["symbol"] and not f["imported"] for f in folder_files()):
        jobs.submit("import", import_folder, label="Import CSV files from data/")


@app.get("/health")
def health():
    return {"ok": True}


# ---------------- instruments & data ----------------
@app.get("/instruments")
def list_instruments():
    out = []
    for sym, ins in instruments.load_universe().items():
        meta = store.read_meta(sym)["months"]
        out.append({"symbol": sym, "name": ins.name, "display": ins.display, "kind": ins.kind,
                    "lot_size": ins.lot_size, "margin_pct": ins.margin_pct, "tick": ins.tick,
                    "has_data": bool(meta), "sources": sorted(set(meta.values())),
                    "synthetic": "synthetic" in meta.values()})
    return out


@app.get("/calendar")
def calendar():
    return {"holidays": HOLIDAYS}


@app.get("/data/status")
def data_status():
    from .data.csv_import import folder_files
    rows = []
    for sym in instruments.load_universe():
        c = store.coverage(sym)
        days = c["days"]
        rows.append({"symbol": sym, "first": c["first"], "last": c["last"], "days": len(days),
                     "full_days": sum(1 for n in days.values() if n >= 370), "bars": sum(days.values()),
                     "tradingview_days": sum(1 for v in store.read_meta(sym).get("day_source", {}).values() if v == "tradingview"),
                     "months": c["months"]})
    return {"symbols": rows, "files": folder_files()}


@app.get("/data/coverage/{symbol}")
def data_coverage(symbol: str, start: str = "2026-01-01", end: str | None = None):
    end = end or dt.date.today().isoformat()
    c = store.coverage(symbol)
    return {"symbol": symbol, "days": c["days"], "gaps": store.gap_report(symbol, start, end),
            "day_source": store.read_meta(symbol).get("day_source", {})}


class ImportIn(BaseModel):
    force: bool = False


@app.post("/data/import")
def data_import(body: ImportIn):
    from .data.csv_import import import_folder
    return {"job": jobs.submit("import", lambda progress: import_folder(body.force, progress),
                               label="Import CSV files from data/")}


@app.post("/data/import-csv")
async def import_csv(symbol: str = Form(...), file: UploadFile = File(...)):
    from .data.csv_import import import_csv as imp
    instruments.get(symbol)  # upload replaces this symbol's bars
    from .data.csv_import import import_tradingview_upload, is_tradingview
    with tempfile.NamedTemporaryFile(suffix=".csv", delete=False) as tmp:
        shutil.copyfileobj(file.file, tmp)
    try:
        if is_tradingview(tmp.name):   # TradingView export: replaces only the days it covers
            return {"kind": "tradingview", **import_tradingview_upload(symbol, tmp.name, file.filename or "export.csv")}
        n = imp(symbol, tmp.name, replace=True)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"kind": "csv", "rows": n}


@app.get("/jobs")
def list_jobs():
    return jobs.recent()


@app.get("/jobs/{jid}")
def job(jid: str):
    j = jobs.get(jid)
    if not j:
        raise HTTPException(404, "job not found")
    return j


# ---------------- charts ----------------
@app.get("/bars/{symbol}")
def bars(symbol: str, start: str | None = None, end: str | None = None, tf: str = "5m", indicators: str = "",
         days: int | None = None):
    """Candles + overlays. indicators="ema:20,vwap,supertrend". days: calendar days back from the last day
    (the chart asks for more as you scroll left); default depends on tf."""
    try:
        instruments.get(symbol)
    except KeyError as e:
        raise HTTPException(404, str(e))
    if not start:
        last = store.coverage(symbol)["last"]
        if not last:
            return {"symbol": symbol, "bars": [], "overlays": {}}
        back = days or {"1m": 3, "3m": 7, "5m": 10, "10m": 20, "15m": 30, "30m": 60, "1h": 120, "D": 400}.get(tf, 10)
        start = (dt.date.fromisoformat(last) - dt.timedelta(days=back)).isoformat()
    df = store.load_resampled(symbol, start, end, "D" if tf == "D" else TIMEFRAMES[tf])   # 5m+ fill gaps from TradingView 5m
    if df.empty:
        return {"symbol": symbol, "bars": [], "overlays": {}}
    ov = {}
    for spec in filter(None, indicators.split(",")):
        name, _, n = spec.partition(":")
        try:
            ov[spec] = _line_json(df["ts"], overlay(df, name, int(n) if n else None))
        except KeyError:
            pass
    return {"symbol": symbol, "tf": tf, "bars": _bars_json(df), "overlays": ov}


@app.get("/opening-lines/{symbol}")
def opening_lines_setup(symbol: str, start: str | None = None, end: str | None = None, replay: bool = False):
    """Opening-lines setup (combo, starting line, doji) per day, from 1-minute bars.
    With replay=true only bars up to the replay clock are used, so nothing leaks from the future."""
    if replay:
        if not hub.session:
            return []
        return opening_lines.setups(hub.session.history(symbol), bar=hub.session.bm)
    else:
        df = store.load_bars(symbol, start, end)
        five = store.five_minute_only(symbol, start, end)       # days with only 5-minute bars: 09:15 + 09:20 candles
        return sorted(opening_lines.setups(df) + opening_lines.setups(five, bar=5), key=lambda x: x["date"])
    return opening_lines.setups(df)


@app.get("/value-area/{symbol}")
def value_area_profiles(symbol: str, start: str | None = None, end: str | None = None, replay: bool = False,
                        bucket: float = 5.0, pct: float = 70.0, mode: str = "prev_day"):
    """The time-at-price profile (POC, VAH, VAL and its rows) each day trades against."""
    from .value_area import day_profiles
    df = (hub.session.history(symbol) if hub.session else pd.DataFrame()) if replay else store.load_bars(symbol, start, end)
    if df.empty:
        return []
    out = day_profiles(df, bucket, pct, mode)
    for p in out:
        p["start_chart"] = _t(pd.Timestamp(p["date"]) + pd.Timedelta(minutes=555))
        p["end_chart"] = _t(pd.Timestamp(p["date"]) + pd.Timedelta(minutes=929))
    return out


@app.get("/opening-lines/{symbol}/trades")
def opening_lines_trades(symbol: str, start: str | None = None, end: str | None = None, replay: bool = False,
                         rules: str = "{}", contract: str = "OPT", capital: float = 1e9):
    """What the entry/exit rules did: every signal (entered or skipped, and why) and every trade,
    filled the way Kite would fill an algo's orders. Replay mode only sees bars up to the clock."""
    r = opening_lines.Rules.from_dict(json.loads(rules or "{}"))
    if replay:
        # live: what the rules did minute by minute during this replay day (never a re-run over loaded bars)
        if not hub.session:
            return {"signals": [], "trades": [], "rules": r.as_dict()}
        hub.session.set_rules(json.loads(rules or "{}"), symbol)
        out = hub.session.live_plan(symbol)
    else:
        df = store.load_bars(symbol, start, end)
        out = opening_lines.simulate(df, symbol, r, capital=capital, contract=contract)
        five = store.five_minute_only(symbol, start, end)
        if not five.empty:                                      # days with only 5-minute bars: the 5-minute mode
            o5 = opening_lines.simulate(five, symbol, opening_lines.Rules.from_dict({**r.as_dict(), "bar": 5}),
                                        capital=capital, contract=contract)
            for k in ("signals", "trades"):
                for x in o5[k]:
                    x["bar"] = 5
                out[k] = sorted(out[k] + o5[k], key=lambda x: x.get("time") or x.get("entry_ts") or "")
            out["predictions"] = opening_lines.prediction_stats(out["signals"])
    for x in out["signals"]:
        x["time_chart"] = _t(pd.Timestamp(x["time"]))
        x["resolved_chart"] = _t(pd.Timestamp(x["resolved_at"])) if x.get("resolved_at") else None
    for x in out["trades"]:
        x["entry_chart"] = _t(pd.Timestamp(x["entry_ts"]))
        x["signal_chart"] = _t(pd.Timestamp(x["signal_ts"])) - 60 * x.get("bar", 1) if x.get("signal_ts") else None
        x["exit_chart"] = _t(pd.Timestamp(x["exit_ts"])) if x.get("exit_ts") else None
        for st in x.get("ladder_steps") or []:
            st["time_chart"] = _t(pd.Timestamp(st["time"]))
    for z in out.get("sr_zones", []):
        z["start_chart"], z["until_chart"] = _t(pd.Timestamp(z["start"])), _t(pd.Timestamp(z["until"]))
        for o in z["occurrences"]:
            o["time_chart"] = _t(pd.Timestamp(o["time"]))
    return {**out, "rules": r.as_dict()}


@app.get("/contracts/{symbol}")
def contracts(symbol: str, price: float | None = None):
    """Contract choices for a symbol, with the margin one lot/unit needs at `price`."""
    out = []
    for code, about in instruments.CONTRACTS.items():
        ins = instruments.contract(symbol, code)
        d = ins.as_dict() | {"about": about}
        if price:
            d["margin_per_lot"] = round(ins.unit_margin(price) * ins.lot_size, 2)
            d["rupees_per_point"] = round(ins.lot_size * ins.point_value, 2)
            if ins.contract == "OPT":
                d["option"] = ins.option_name(price, True)
        out.append(d)
    return out


@app.get("/opening-lines-rules")
def opening_lines_rules():
    return opening_lines.Rules().as_dict()


class AutoIn(BaseModel):
    enabled: bool
    rules: dict = {}
    symbol: str = "NIFTY"


# ---------------- strategies & backtests ----------------
@app.get("/strategies")
def strategies():
    return [c.describe() for c in REGISTRY.values()]


class BacktestIn(BaseModel):
    symbols: list[str]
    strategy: str = "orb"
    params: dict = {}
    timeframe: str = "5m"
    start: str = "2026-01-01"
    end: str | None = None
    sessions: str = "09:15-11:15,12:15-14:15"
    capital: float = 100000
    sizing: str = "risk_pct"
    sizing_value: float = 1.0
    product: str = "MIS"
    slippage_pct: float = 0.01
    flat_at_session_end: bool = True
    squareoff_time: str = "15:20"
    contract: str = "OPT"
    bars: str = "1m"            # 1m | 5m (TradingView 5-minute store)
    name: str = ""


def _cfg(body: BacktestIn, **over) -> BacktestConfig:
    d = body.model_dump()
    d["end"] = d["end"] or dt.date.today().isoformat()
    d.update(over)
    names = {f.name for f in fields(BacktestConfig)}
    return BacktestConfig(**{k: v for k, v in d.items() if k in names})


@app.post("/backtest")
def backtest(body: BacktestIn):
    cfg = _cfg(body)
    make(cfg.strategy, cfg.params)  # validate early
    label = body.name or f"{REGISTRY[cfg.strategy].name} · {', '.join(cfg.symbols[:3])}"
    return {"job": jobs.submit("backtest", lambda progress: run_backtest(cfg, progress), label=label)}


class SweepIn(BaseModel):
    base: BacktestIn
    param: str
    values: list


@app.post("/sweep")
def sweep(body: SweepIn):
    """Run the same backtest for several values of one parameter (or of 'sessions'/'timeframe'/'strategy')."""
    def work(progress):
        ids = []
        for i, v in enumerate(body.values):
            progress(i, len(body.values), f"{body.param} = {v}")
            if body.param in ("sessions", "timeframe", "strategy", "sizing_value", "capital"):
                cfg = _cfg(body.base, **{body.param: v})
            else:
                cfg = _cfg(body.base, params={**body.base.params, body.param: v})
            cfg.name = f"{body.base.name or cfg.strategy} [{body.param}={v}]"
            ids.append(run_backtest(cfg))
        return ids
    return {"job": jobs.submit("sweep", work, label=f"sweep {body.param} × {len(body.values)}")}


def _meta(rid: str) -> dict:
    f = RUNS_DIR / rid / "meta.json"
    if not f.exists():
        raise HTTPException(404, "run not found")
    return json.loads(f.read_text())


def _trades(rid: str) -> pd.DataFrame:
    f = RUNS_DIR / rid / "trades.parquet"
    return pd.read_parquet(f) if f.exists() else pd.DataFrame()


def _equity(rid: str) -> pd.DataFrame:
    return pd.read_parquet(RUNS_DIR / rid / "equity.parquet")


@app.get("/runs")
def runs():
    out = []
    for d in sorted(RUNS_DIR.iterdir(), reverse=True):
        if (d / "meta.json").exists():
            m = json.loads((d / "meta.json").read_text())
            c = m["config"]
            out.append({"id": m["id"], "created": m["created"], "name": c.get("name") or "",
                        "strategy": m["strategy"]["name"], "strategy_key": m["strategy"]["key"],
                        "symbols": c["symbols"], "start": c["start"], "end": c["end"], "timeframe": c["timeframe"],
                        "sessions": c["sessions"], "capital": c["capital"], "summary": m["summary"],
                        "synthetic": bool(m.get("synthetic_symbols")), "source": m.get("source", "backtest")})
    return out


@app.get("/runs/{rid}")
def run(rid: str):
    m = _meta(rid)
    t = _trades(rid)
    if not t.empty:
        t["month"] = pd.to_datetime(t["exit_ts"]).dt.strftime("%Y-%m")
        t["weekday"] = pd.to_datetime(t["entry_ts"]).dt.day_name()
        t["hour"] = pd.to_datetime(t["entry_ts"]).dt.strftime("%H:00")
    m["groups"] = {k: group_trades(t, k) for k in
                   ("session_label", "symbol", "direction", "exit_reason", "month", "weekday", "hour")}
    return m


@app.delete("/runs/{rid}")
def delete_run(rid: str):
    d = RUNS_DIR / rid
    if not (d / "meta.json").exists():
        raise HTTPException(404, "run not found")
    shutil.rmtree(d)
    return {"ok": True}


@app.get("/runs/{rid}/daily")
def run_daily(rid: str):
    m = _meta(rid)
    d = daily_table(_trades(rid), _equity(rid), m["config"]["capital"])
    d["date"] = d["date"].map(lambda x: x.isoformat())
    return json_records(d)


@app.get("/runs/{rid}/trades")
def run_trades(rid: str, start: str | None = None, end: str | None = None):
    t = _trades(rid)
    if t.empty:
        return []
    if start:
        t = t[t["entry_ts"] >= start]
    if end:
        t = t[t["entry_ts"] < (pd.Timestamp(end) + pd.Timedelta(days=1)).isoformat()]
    return json_safe(t)


@app.get("/runs/{rid}/equity")
def run_equity(rid: str):
    """Daily close equity + drawdown (minute data stays server side)."""
    eq = _equity(rid)
    if eq.empty:
        return []
    daily = eq.groupby(eq["ts"].dt.date).last().reset_index(drop=True)
    dd = drawdown_series(daily)
    dd["date"] = dd["ts"].dt.strftime("%Y-%m-%d")
    return json_records(dd[["date", "equity", "drawdown"]])


@app.get("/runs/{rid}/intraday")
def run_intraday(rid: str, start: str, end: str, step: int = 5):
    """Per-day intraday P&L curves (every `step` minutes) for sparklines."""
    eq = _equity(rid)
    cap = float(_meta(rid)["config"]["capital"])
    out = {}
    prev = cap
    for d, g in eq.groupby(eq["ts"].dt.strftime("%Y-%m-%d")):
        if start <= d <= end:
            out[d] = [round(float(v) - prev, 2) for v in g["equity"].iloc[::step]] + [round(float(g["equity"].iloc[-1]) - prev, 2)]
        prev = float(g["equity"].iloc[-1])
    return out


@app.get("/snapshot")
def snapshot(symbols: str = "NIFTY"):
    """Last close and day change from stored data (top-bar tickers when no replay is running)."""
    out = {}
    for s in symbols.split(","):
        last = store.coverage(s)["last"]
        if not last:
            continue
        df = store.load_bars(s, (dt.date.fromisoformat(last) - dt.timedelta(days=7)).isoformat(), last)
        d = resample_daily(df)
        if d.empty:
            continue
        ltp = float(d["close"].iloc[-1])
        pc = float(d["close"].iloc[-2]) if len(d) > 1 else float(d["open"].iloc[-1])
        out[s] = {"ltp": round(ltp, 2), "prev_close": round(pc, 2), "change": round(ltp - pc, 2),
                  "change_pct": round((ltp - pc) / pc * 100, 2), "date": last}
    return out


def _day_summaries(df: pd.DataFrame, n: int, step: int = 5) -> list[dict]:
    """Last n sessions in df (1-minute bars): OHLC, gap, range, and the intraday path as % from the open."""
    if df.empty:
        return []
    out = []
    days = list(df.groupby(df["ts"].dt.normalize(), sort=True))
    prev_close = None
    rows = []
    for day, g in days:
        o, h, l, c = float(g["open"].iloc[0]), float(g["high"].max()), float(g["low"].min()), float(g["close"].iloc[-1])
        mins = (g["ts"].dt.hour * 60 + g["ts"].dt.minute - 555).to_numpy()
        closes = g["close"].to_numpy()
        hi_run = g["high"].cummax().to_numpy()
        lo_run = g["low"].cummin().to_numpy()
        idx = list(range(0, len(g), step)) + ([len(g) - 1] if (len(g) - 1) % step else [])
        rows.append({
            "date": day.date().isoformat(), "open": round(o, 2), "high": round(h, 2), "low": round(l, 2),
            "close": round(c, 2), "prev_close": round(prev_close, 2) if prev_close else None,
            "change": round(c - prev_close, 2) if prev_close else None,
            "change_pct": round((c - prev_close) / prev_close * 100, 2) if prev_close else None,
            "gap": round(o - prev_close, 2) if prev_close else None,
            "range": round(h - l, 2), "range_pct": round((h - l) / o * 100, 2),
            "high_time": g["ts"].iloc[int(g["high"].to_numpy().argmax())].strftime("%H:%M"),
            "low_time": g["ts"].iloc[int(g["low"].to_numpy().argmin())].strftime("%H:%M"),
            "bars": int(len(g)), "last_time": g["ts"].iloc[-1].strftime("%H:%M"),
            "path": [{"m": int(mins[i]), "pct": round((closes[i] - o) / o * 100, 3),
                      "hi": round((hi_run[i] - o) / o * 100, 3), "lo": round((lo_run[i] - o) / o * 100, 3)} for i in idx],
        })
        prev_close = c
    rows = rows[-n:]
    avg_range = sum(r["range"] for r in rows) / len(rows) if rows else 0
    for r in rows:
        r["range_vs_avg"] = round(r["range"] / avg_range, 2) if avg_range else None
        out.append(r)
    return out


@app.get("/days/{symbol}")
def day_compare(symbol: str, end: str, n: int = 10):
    """Last n full sessions ending on `end` (for the Results Day view)."""
    df = store.load_bars(symbol, (dt.date.fromisoformat(end) - dt.timedelta(days=n * 2 + 10)).isoformat(), end)
    return _day_summaries(df, n)


@app.get("/replay/days")
def replay_days(symbol: str = "NIFTY", n: int = 10):
    """Previous sessions in full + today's session up to the replay clock (running high/low)."""
    if not hub.session:
        raise HTTPException(400, "start a replay first")
    s = hub.session
    df = store.load_bars(symbol, s.day - dt.timedelta(days=n * 2 + 10), s.day, tf=s.tf)
    df = df[df["ts"] < s.ts(s.minute)]
    return _day_summaries(df, n)


@app.get("/data/days")
def data_days(symbol: str = "NIFTY"):
    """Days with data (for date pickers): 1-minute days plus TradingView 5-minute-only days."""
    return sorted(set(store.coverage(symbol)["days"]) | set(store.coverage(symbol, tf="5m")["days"]))


@app.get("/runs/{rid}/day/{day}")
def run_day(rid: str, day: str, symbol: str | None = None):
    """Everything the Day view needs: candles + strategy overlays + trade markers + intraday P&L curve."""
    m = _meta(rid)
    cfg = m["config"]
    t = _trades(rid)
    td = t[t["entry_ts"].str.startswith(day)] if not t.empty else t
    syms = cfg["symbols"]
    symbol = symbol or (td["symbol"].iloc[0] if not td.empty else syms[0])
    eq = _equity(rid)
    eq_day = eq[eq["ts"].dt.strftime("%Y-%m-%d") == day]
    base = float(eq[eq["ts"] < pd.Timestamp(day)]["equity"].iloc[-1]) if (eq["ts"] < pd.Timestamp(day)).any() \
        else float(cfg["capital"])
    pnl_curve = [{"time": _t(r.ts), "value": round(r.equity - base, 2)} for r in eq_day.itertuples(index=False)]
    df = store.load_bars(symbol, (pd.Timestamp(day) - pd.Timedelta(days=15)).date(), day)
    tfb = resample(df, TIMEFRAMES[cfg["timeframe"]])
    overlays = {}
    if not tfb.empty:
        strat = make(cfg["strategy"], m["strategy"]["params"])
        sig = strat.signals(tfb)
        mask = tfb["ts"].dt.strftime("%Y-%m-%d") == day
        for col in strat.plots():
            overlays[col] = _line_json(tfb.loc[mask, "ts"], sig.loc[mask, col])
        tfb = tfb[mask]
    sym_trades = td[td["symbol"] == symbol] if not td.empty else td
    return {"date": day, "symbol": symbol, "symbols": syms, "timeframe": cfg["timeframe"],
            "sessions": cfg["sessions"], "bars": _bars_json(tfb), "overlays": overlays,
            "trades": json_safe(td) if not td.empty else [],
            "markers": _markers(sym_trades), "pnl_curve": pnl_curve,
            "is_trading_day": is_trading_day(day), "holiday": HOLIDAYS.get(day)}


@app.get("/e1-5m/{rid}/day/{day}")
def e1_5m_day(rid: str, day: str):
    """E1 · 5-min run, one day: 5-minute candles from the data set the run used, the 1-minute opening candles,
    the starting line and levels, and each trade as expected (in at the signal close) vs actual (filled)."""
    from . import e1_5m
    m = _meta(rid)
    if m["strategy"]["key"] != "e1_5m":
        raise HTTPException(400, "not an E1 · 5-min run")
    rep = m["summary"].get("e1_5m", {})
    sym = m["config"]["symbols"][0]
    t = _trades(rid)
    td = t[t["entry_ts"].str.startswith(day)] if not t.empty else t
    keys = {v: k for k, v in e1_5m.SOURCES.items()}
    src = keys.get(td["source"].iloc[0]) if not td.empty else None
    bars = pd.DataFrame()
    for s in ([src] if src else list(rep.get("sources", {}))):
        bars = e1_5m.load_5m(s, day, day, sym)
        if not bars.empty:
            src = s
            break
    ol = e1_5m.opening_lines(sym, day, day).get(pd.Timestamp(day).date())
    one = store.load_bars(sym, day, day)
    opening = one[(one["ts"].dt.hour == 9) & (one["ts"].dt.minute.isin([15, 16]))]
    rules = rep.get("rules", {})
    step = float(rules.get("step", 50)); band = float(rules.get("band", 15))
    levels = []
    if ol and ol.get("line") is not None and not bars.empty:
        lo, hi = float(bars["low"].min()) - step, float(bars["high"].max()) + step
        k0, k1 = int((lo - ol["line"]) // step), int((hi - ol["line"]) // step) + 1
        levels = [round(ol["line"] + k * step, 2) for k in range(k0, k1 + 1)]
    return {"date": day, "symbol": sym, "source": src, "source_label": e1_5m.SOURCES.get(src or "", ""),
            "bars": _bars_json(bars) if not bars.empty else [], "opening": _bars_json(opening),
            "line": ol, "levels": levels, "band": band, "step": step,
            "trades": json_safe(td) if not td.empty else []}


@app.get("/e1-5m/{rid}/days")
def e1_5m_days(rid: str):
    """Per-day totals of an E1 · 5-min run (for the day picker)."""
    t = _trades(rid)
    if t.empty:
        return []
    t["day"] = t["entry_ts"].str.slice(0, 10)
    g = t.groupby("day").agg(trades=("net", "size"), net=("net", "sum"), targets=("exit_reason", lambda s: int((s == "target").sum())),
                             points=("points", "sum"), exp_points=("exp_points", "sum"))
    g = g.reset_index()
    g["net"] = g["net"].round(2); g["points"] = g["points"].round(1); g["exp_points"] = g["exp_points"].round(1)
    return json_records(g)


def _markers(t: pd.DataFrame) -> list[dict]:
    out = []
    for r in t.itertuples(index=False):
        long_ = r.direction == "LONG"
        out.append({"time": _t(pd.Timestamp(r.entry_ts)), "position": "belowBar" if long_ else "aboveBar",
                    "shape": "arrowUp" if long_ else "arrowDown", "kind": "entry",
                    "text": f"{'BUY' if long_ else 'SELL'} {r.qty} @ {r.entry_price:,.2f}", "price": r.entry_price})
        out.append({"time": _t(pd.Timestamp(r.exit_ts)), "position": "aboveBar" if long_ else "belowBar",
                    "shape": "circle", "kind": "exit", "win": bool(r.net > 0),
                    "text": f"{r.exit_reason} @ {r.exit_price:,.2f} ({'+' if r.net > 0 else ''}₹{r.net:,.0f})",
                    "price": r.exit_price})
    return sorted(out, key=lambda x: x["time"])


# ---------------- order window helpers ----------------
class EstimateIn(BaseModel):
    symbol: str
    side: str
    qty: int
    price: float
    product: str = "MIS"
    contract: str | None = None


@app.post("/estimate")
def order_estimate(body: EstimateIn):
    day = hub.session.day if hub.session else dt.date.today()
    contract = body.contract or (hub.session.broker.contract if hub.session else "FUT")
    return estimate(body.symbol, body.side, body.qty, body.price, body.product, day, contract)


# ---------------- replay (manual paper trading) ----------------
class ReplayStartIn(BaseModel):
    date: str
    capital: float = 100000
    keep_account: bool = False
    speed: float = 60
    start_time: str | None = None   # "HH:MM": bar replay starts here (earlier bars are history)
    contract: str = "OPT"           # OPT (default: ATM options) | FUT (lots) | UNITS (single units, small accounts) | OPT (ATM options)


@app.post("/replay/start")
async def replay_start(body: ReplayStartIn):
    hub.pause()
    old = hub.session
    was_practice = bool(old and old.practice)
    if was_practice:                         # a practice day is settled into the account, not saved as a run
        old.close_practice()
        old.saved_n = len(old.broker.trades)
    if old and len(old.broker.trades) > old.saved_n:   # never lose a day's trades: save them before moving on
        try:
            _save_session(old)
        except Exception:
            pass
    broker = None
    if body.keep_account and hub.session and not was_practice:
        broker = hub.session.broker
        broker.positions = {k: p for k, p in broker.positions.items() if p.qty}
    try:
        if broker is not None and broker.contract != body.contract:
            raise ValueError("Carry account keeps the old contract. Turn it off to switch between futures and units.")
        s = ReplaySession(dt.date.fromisoformat(body.date), body.capital, broker, contract=body.contract)
    except ValueError as e:
        raise HTTPException(400, str(e))
    s.speed = body.speed
    if body.start_time:
        s.fast_forward(body.start_time)
    hub.session = s
    tick = s.tick(False)
    await hub.broadcast(tick)
    return tick


@app.post("/replay/auto")
async def replay_auto(body: AutoIn):
    """Auto-trading: the strategy places and exits orders by itself as the replay plays."""
    if not hub.session:
        raise HTTPException(400, "start a replay first")
    if hub.session.practice:
        raise HTTPException(400, "Practice days are traded by hand: auto-trading is off")
    hub.session.set_auto(body.rules if body.enabled else None, body.symbol)
    await _push()
    return {"enabled": hub.session.auto is not None}


@app.get("/replay/state")
def replay_state():
    if not hub.session:
        return {"type": "idle"}
    return hub.session.tick(hub.session.finished)


@app.get("/replay/bars/{symbol}")
def replay_bars(symbol: str, tf: str = "1m", indicators: str = ""):
    if not hub.session:
        raise HTTPException(400, "start a replay first")
    df = hub.session.history(symbol)
    # a 5-minute day can't show smaller candles
    df = resample(df, max(TIMEFRAMES.get(tf, 1), hub.session.bm)) if tf != "D" else resample_daily(df)
    ov = {}
    for spec in filter(None, indicators.split(",")):
        name, _, n = spec.partition(":")
        try:
            ov[spec] = _line_json(df["ts"], overlay(df, name, int(n) if n else None))
        except KeyError:
            pass
    return {"symbol": symbol, "tf": tf, "bars": _bars_json(df), "overlays": ov}


class OrderIn(BaseModel):
    symbol: str
    side: str
    qty: int
    order_type: str = "MARKET"
    product: str = "MIS"
    price: float | None = None
    trigger: float | None = None


async def _push():
    if hub.session:
        await hub.broadcast(hub.session.tick(hub.session.finished))


@app.post("/replay/orders")
async def replay_order(body: OrderIn):
    if not hub.session:
        raise HTTPException(400, "start a replay first")
    o = hub.session.broker.place_order(body.symbol, body.side, body.qty, body.order_type, body.product,
                                       body.price, body.trigger)
    await _push()
    return o.as_dict()


class ModifyIn(BaseModel):
    qty: int | None = None
    price: float | None = None
    trigger: float | None = None
    order_type: str | None = None


@app.put("/replay/orders/{oid}")
async def replay_modify(oid: str, body: ModifyIn):
    try:
        o = hub.session.broker.modify_order(oid, body.qty, body.price, body.trigger, body.order_type)
    except (OrderError, KeyError, AttributeError) as e:
        raise HTTPException(400, str(e))
    await _push()
    return o.as_dict()


@app.delete("/replay/orders/{oid}")
async def replay_cancel(oid: str):
    try:
        o = hub.session.broker.cancel_order(oid)
    except (KeyError, AttributeError) as e:
        raise HTTPException(400, str(e))
    await _push()
    return o.as_dict()


class ExitIn(BaseModel):
    symbol: str
    product: str = "MIS"


@app.post("/replay/positions/exit")
async def replay_exit(body: ExitIn):
    s = hub.session
    if not s:
        raise HTTPException(400, "start a replay first")
    s.broker.square_off(body.symbol, s.broker.now, reason="exit (manual)", products=(body.product,))
    await _push()
    return {"ok": True}


@app.post("/replay/save")
def replay_save():
    """Save the replay account's trades as a run, so it shows up in Results / Dashboard."""
    s = hub.session
    if not s or not s.broker.trades:
        raise HTTPException(400, "no closed trades in this replay yet")
    return {"id": _save_session(s)}


def _save_session(s) -> str:
    from .backtest import save_run
    from .metrics import summarize
    trades = pd.DataFrame([t.as_dict() for t in s.broker.trades])
    trades["session"] = trades["strategy"].fillna("Manual") if "strategy" in trades else "Manual"
    trades["session_label"] = trades["session"].map(lambda v: "Opening lines (auto)" if v == "opening_lines" else "Manual (replay)")
    equity = pd.DataFrame({"ts": pd.to_datetime(s.equity_ts), "equity": s.equity_val})
    cap = s.broker.opening_capital
    res = {"config": {"symbols": sorted(trades["symbol"].unique()), "strategy": "manual", "params": {},
                      "timeframe": "1m", "start": s.day.isoformat(), "end": s.day.isoformat(),
                      "sessions": "all", "capital": cap, "name": f"Replay {s.day.isoformat()}"},
           "strategy": {"key": "manual", "name": "Manual (replay)", "params": {}},
           "summary": summarize(trades, equity, cap), "trades": trades, "equity": equity,
           "orders": s.broker.orders_view(), "source": "replay", "plots": [], "synthetic_symbols": []}
    if s.auto:
        res["config"]["name"] = f"Replay {s.day.isoformat()} · auto (opening lines)"
    s.saved_n = len(s.broker.trades)
    return save_run(res)


# ---------------- practice account (hand trading with fake money, kept in data/practice.db) ----------------
class PracticeStartIn(BaseModel):
    date: str | None = None          # None: a random day you haven't practised yet
    start_time: str | None = None
    contract: str = "OPT"
    speed: float = 60


@app.post("/practice/start")
async def practice_start(body: PracticeStartIn):
    import random
    from . import practice
    hub.pause()
    old = hub.session
    if old and old.practice:
        old.close_practice()
        old.saved_n = len(old.broker.trades)
    elif old and len(old.broker.trades) > old.saved_n:
        try:
            _save_session(old)
        except Exception:
            pass
    practice.settle_orphans()               # days left open by an app restart
    acct = practice.account()
    if acct["cash"] <= 0:
        raise HTTPException(400, "The practice account has no cash. Add funds or reset it.")
    day = body.date
    if not day:
        df = store.load_bars("NIFTY")
        done = practice.practiced_dates()
        pool = sorted({d.isoformat() for d in df["ts"].dt.date.unique()} - done)
        if not pool:
            raise HTTPException(400, "You've practised every day there is data for. Pick a day.")
        day = random.choice(pool[1:] or pool)       # skip the very first day: no previous close
    try:
        s = ReplaySession(dt.date.fromisoformat(day), acct["cash"], contract=body.contract)
    except ValueError as e:
        raise HTTPException(400, str(e))
    s.speed = body.speed
    if body.start_time:
        s.fast_forward(body.start_time)
    s.snaps.clear()
    s.practice = practice.open_day(day, body.contract)
    hub.session = s
    tick = s.tick(False)
    await hub.broadcast(tick)
    return tick


@app.post("/practice/end")
async def practice_end():
    s = hub.session
    if not s or not s.practice:
        raise HTTPException(400, "no practice day running")
    hub.pause()
    day = s.close_practice()
    s.saved_n = len(s.broker.trades)
    await _push()
    return day


@app.get("/practice/account")
def practice_account():
    from . import practice
    s = hub.session
    practice.settle_orphans(s.practice["day_id"] if s and s.practice else None)
    live = None
    if s and s.practice:
        f = s.broker.funds()
        live = {**s.practice, "net_pnl": f["net_pnl"], "equity": round(s.practice["cash_before"] + f["net_pnl"], 2)}
    return {"account": practice.account(), "stats": practice.stats(), "days": practice.days(), "live": live}


@app.get("/practice/trades")
def practice_trades(day_id: int | None = None):
    from . import practice
    return practice.trades(day_id)


@app.get("/practice/days/{day_id}/orders")
def practice_orders(day_id: int):
    from . import practice
    return practice.orders(day_id)


class JournalIn(BaseModel):
    setup: str | None = None
    note: str | None = None
    tags: str | None = None
    rating: int | None = None
    mistake: str | None = None


@app.patch("/practice/trades/{trade_id}")
def practice_journal(trade_id: int, body: JournalIn):
    from . import practice
    try:
        return practice.update_trade(trade_id, body.model_dump())
    except KeyError:
        raise HTTPException(404, "no such trade")


class DayNoteIn(BaseModel):
    note: str


@app.patch("/practice/days/{day_id}")
def practice_day_note(day_id: int, body: DayNoteIn):
    from . import practice
    practice.update_day_note(day_id, body.note)
    return {"ok": True}


class FundsIn(BaseModel):
    amount: float
    note: str = ""


@app.post("/practice/funds")
def practice_funds(body: FundsIn):
    from . import practice
    if hub.session and hub.session.practice:
        raise HTTPException(400, "Finish the practice day first (End day), then add or withdraw funds.")
    try:
        return practice.add_funds(body.amount, body.note)
    except ValueError as e:
        raise HTTPException(400, str(e))


class ResetIn(BaseModel):
    capital: float = 100000


@app.post("/practice/reset")
def practice_reset(body: ResetIn):
    from . import practice
    if hub.session and hub.session.practice:
        raise HTTPException(400, "Finish the practice day first (End day).")
    return practice.reset(body.capital)


@app.delete("/practice/days/{day_id}")
async def practice_delete_day(day_id: int):
    """Delete a practice day. The running day is discarded: the replay stops and nothing of it is kept."""
    from . import practice
    s = hub.session
    if s and s.practice and s.practice["day_id"] == day_id:
        hub.pause()
        s.practice = None
        hub.session = None
        await hub.broadcast({"type": "idle"})
    try:
        day = practice.delete_day(day_id)
    except KeyError:
        raise HTTPException(404, "no such practice day")
    return {"deleted": day_id, "date": day["date"], "account": practice.account()}


@app.delete("/practice/trades/{trade_id}")
def practice_delete_trade(trade_id: int):
    from . import practice
    try:
        t = practice.delete_trade(trade_id)
    except KeyError:
        raise HTTPException(404, "no such trade")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"deleted": trade_id, "net": t["net"], "account": practice.account()}


@app.get("/practice/ledger")
def practice_ledger():
    from . import practice
    return practice.ledger()


@app.websocket("/replay/ws")
async def replay_ws(ws: WebSocket):
    await ws.accept()
    hub.clients.add(ws)
    if hub.session:
        await ws.send_json(hub.session.tick(hub.session.finished))
    try:
        while True:
            msg = await ws.receive_json()
            cmd = msg.get("cmd")
            s = hub.session
            if not s:
                continue
            if s.practice and cmd in ("back", "start", "reverse") or (s.practice and cmd == "jump" and
                    int(str(msg.get("to", "09:30")).split(":")[0]) * 60 + int(str(msg.get("to", "09:30")).split(":")[1]) < s.minute):
                await ws.send_json({**s.tick(s.finished), "notice": "Practice: no going back. Trade it like a live day."})
                continue
            if cmd == "play":
                hub.play()
            elif cmd == "pause":
                hub.pause()
                await _push()
            elif cmd == "step":
                hub.pause()
                await hub.broadcast(s.step())
            elif cmd == "speed":
                s.speed = float(msg.get("value", 60))
                await _push()
            elif cmd == "advance":   # step N bars at once
                hub.pause()
                for _ in range(max(1, -(-min(375, int(msg.get("n", 1))) // s.bm))):   # n minutes, in bars
                    if s.finished:
                        break
                    s.step()
                await _push()
            elif cmd == "jump":   # go to HH:MM: fast-forward, or rewind when it is earlier than now
                hub.pause()
                h, mnt = str(msg.get("to", "09:30")).split(":")
                target = int(h) * 60 + int(mnt)
                if target < s.minute:
                    s.rewind_to(target)
                while s.minute < target and not s.finished:
                    s.step()
                await _push()
            elif cmd == "back":   # step N bars backwards (undoes what happened in them)
                hub.pause()
                s.back(max(1, min(375, int(msg.get("n", 1)))))
                await _push()
            elif cmd == "start":   # back to the earliest point of the day
                hub.pause()
                s.rewind_to(s.earliest)
                await _push()
            elif cmd == "reverse":   # play backwards
                hub.play_back()
                await _push()
    except WebSocketDisconnect:
        hub.clients.discard(ws)
