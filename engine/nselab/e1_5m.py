"""E1 on 5-minute candles: the Finance Trends E1 entry, traded and exited on 5-minute bars.

The user's test (8 Dec 2026):
  S1/S2  Starting line from the first two 1-MINUTE candles (09:15, 09:16), unchanged: the 1st candle's low when
         the 2nd is green, its high when the 2nd is red. A doji in either means no line and no trades that day.
  L1     A level every `step` (50) points from the line, each with a ±`band` (15) noise band.
  E1     (Finance Trends) on a 5-minute candle: a green candle whose close crosses a level's +15 line upward
         (previous 5-min close below it, this close at/above it) buys; a red candle crossing a level's -15 line
         downward sells. One trade at a time (E3); no new entries from 15:00 (E12).
  Order  Signal at the candle's close; MARKET entry at the next 5-minute candle's open (Kite).
  Target `target_pts` (20) points from the entry, or the next level if that is nearer, filled on a wick (LIMIT).
  Stop   The signal candle's low (buy) / high (sell), SL-M on a touch. A candle touching both counts as the stop.
  Exit   Otherwise squared off at 15:20 (or the day's last candle).

Each trade is kept twice: "expected" (the plan: in at the signal close, no slippage) and "actual" (filled at the next
open with slippage, target re-measured from the fill), so the chart can show both. Money is 1 ATM option lot,
modelled like the simulated broker: ₹100 premium, delta 0.5, 65 qty, Zerodha option charges.

Data sets (5-minute):
  csv_10y      data/5min_N50_10yr.csv.zip  (2015-01-09 -> 2021-03-25), imported to data/bars_5m_csv
  tradingview  data/bars_5m                (TradingView, 2026-05-18 -> 2026-12-04)
  resampled    our 1-minute store resampled to 5 minutes (2015 -> 2026; identical to the CSV where both exist)
Only days that also have the two 1-minute opening candles can be traded.
"""
from __future__ import annotations

import datetime as dt
import math
import zipfile
from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd

from . import instruments
from .broker.charges import order_charges
from .config import DATA_DIR
from .data import store
from .instruments import round_tick
from .sessions import resample

CSV_ZIP = DATA_DIR / "5min_N50_10yr.csv.zip"
CSV_TF = "5m_csv"
SOURCES = {"csv_10y": "5-min CSV (2015–2021)", "tradingview": "TradingView 5-min (2026)",
           "resampled": "1-min store → 5-min (2015–2026)"}
DATASETS = {"both": ("csv_10y", "tradingview"), "csv_10y": ("csv_10y",), "tradingview": ("tradingview",),
            "resampled": ("resampled",)}


# ---------------- data ----------------
def import_csv_zip(symbol: str = "NIFTY") -> int:
    """Import the 10-year 5-minute CSV (zip) into data/bars_5m_csv once."""
    if not CSV_ZIP.exists():
        return 0
    with zipfile.ZipFile(CSV_ZIP) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        df = pd.read_csv(z.open(name))
    df = df.rename(columns={"date": "ts"})
    return store.save_bars(symbol, df, source="csv-5m-10yr", tf=CSV_TF)


def load_5m(source: str, start, end, symbol: str = "NIFTY") -> pd.DataFrame:
    if source == "csv_10y":
        if not store.read_meta(symbol, CSV_TF)["months"]:
            import_csv_zip(symbol)
        return store.load_bars(symbol, start, end, tf=CSV_TF)
    if source == "tradingview":
        return store.load_bars(symbol, start, end, tf="5m")
    one = store.load_bars(symbol, start, end)
    return resample(one, 5).drop(columns=["end_ts"], errors="ignore") if not one.empty else one


def opening_lines(symbol: str, start, end) -> dict[dt.date, dict]:
    """Starting line per day from the 09:15 and 09:16 one-minute candles (S1-S3)."""
    one = store.load_bars(symbol, start, end)
    if one.empty:
        return {}
    m = one["ts"].dt.hour * 60 + one["ts"].dt.minute
    first = one[(m == 555) | (m == 556)]
    out = {}
    for day, g in first.groupby(first["ts"].dt.date):
        if len(g) < 2:
            continue
        c1, c2 = g.iloc[0], g.iloc[1]
        col = lambda c: "green" if c.close > c.open else "red" if c.close < c.open else "doji"
        k1, k2 = col(c1), col(c2)
        if "doji" in (k1, k2):
            out[day] = {"line": None, "combo": f"{k1}/{k2}", "why": "doji in the opening candles: no trades"}
            continue
        low = k2 == "green"
        out[day] = {"line": float(c1.low if low else c1.high), "combo": f"{k1}/{k2}",
                    "why": f"1st candle's {'low' if low else 'high'} ({k2} 2nd candle)",
                    "c1": [float(c1.open), float(c1.high), float(c1.low), float(c1.close)],
                    "c2": [float(c2.open), float(c2.high), float(c2.low), float(c2.close)]}
    return out


# ---------------- rules ----------------
@dataclass
class E1Rules:
    data: str = "both"
    step: float = 50.0
    band: float = 15.0
    target_pts: float = 20.0
    target_mode: str = "nearer"       # nearer: the nearer of target_pts and the next level | points | level
    direction: str = "both"
    entry_until: str = "15:00"
    squareoff: str = "15:20"
    max_trades: int = 0               # a day, 0 = no limit
    lots: int = 1
    slippage_pct: float = 0.01

    @staticmethod
    def minutes(hhmm: str) -> int:
        h, m = hhmm.split(":")
        return int(h) * 60 + int(m)


def _signal(line: float, r: E1Rules, o: float, prev_close: float, close: float):
    """FT E1: (side, level) when this candle's close crosses a level's ±band line in its colour's direction."""
    if close < o:
        k = math.ceil((close + r.band - line) / r.step)
        level = line + k * r.step
        if close <= level - r.band < prev_close:
            return -1, level
    elif close > o:
        k = math.floor((close - r.band - line) / r.step)
        level = line + k * r.step
        if prev_close < level + r.band <= close:
            return 1, level
    return None


def _target(r: E1Rules, side: int, entry: float, level: float) -> float:
    nxt = level + side * r.step
    pts = entry + side * r.target_pts
    if r.target_mode == "points":
        return pts
    if r.target_mode == "level":
        return nxt
    return min(pts, nxt) if side > 0 else max(pts, nxt)


def _walk(bars: list[tuple], start: int, side: int, entry: float, target: float, stop: float, sq_min: int,
          slip: float, first_open_checked: bool) -> tuple[int, float, str]:
    """Run a trade over 5-minute bars from index `start`: (exit bar index, exit price, reason).
    The bar at `start` may be the fill bar (its open is the entry, so only its high/low count)."""
    for i in range(start, len(bars)):
        ts, o, h, l, c, m = bars[i]
        if m >= sq_min:                                    # square-off at the open of the 15:20 candle
            return i, o * (1 - side * slip), "square-off 15:20"
        if not (first_open_checked and i == start):        # gaps through a resting order fill at the open
            if (side > 0 and o <= stop) or (side < 0 and o >= stop):
                return i, o * (1 - side * slip), "stop"
            if (side > 0 and o >= target) or (side < 0 and o <= target):
                return i, o, "target"
        hit_stop = l <= stop if side > 0 else h >= stop
        hit_tgt = h >= target if side > 0 else l <= target
        if hit_stop:                                       # both on one candle: the stop is assumed first
            return i, stop * (1 - side * slip), "stop"
        if hit_tgt:
            return i, target, "target"
    ts, o, h, l, c, m = bars[-1]
    return len(bars) - 1, c * (1 - side * slip), "day end"


def run_day(day_bars: pd.DataFrame, line: float, r: E1Rules) -> tuple[list[dict], dict]:
    """All E1 trades of one day. Returns (trades, counts)."""
    bars = [(row.ts, float(row.open), float(row.high), float(row.low), float(row.close),
             row.ts.hour * 60 + row.ts.minute) for row in day_bars.itertuples(index=False)]
    until, sq = E1Rules.minutes(r.entry_until), E1Rules.minutes(r.squareoff)
    slip = r.slippage_pct / 100
    trades, counts = [], {"signals": 0, "taken": 0, "busy": 0, "late": 0, "no_room": 0, "direction": 0, "limit": 0}
    free_from = 1
    for i in range(1, len(bars) - 1):
        ts, o, h, l, c, m = bars[i]
        sig = _signal(line, r, o, bars[i - 1][4], c)
        if not sig:
            continue
        side, level = sig
        counts["signals"] += 1
        close_min = m + 5
        if i < free_from:
            counts["busy"] += 1
            continue
        if close_min > until:
            counts["late"] += 1
            continue
        if (r.direction == "long" and side < 0) or (r.direction == "short" and side > 0):
            counts["direction"] += 1
            continue
        if r.max_trades and len(trades) >= r.max_trades:
            counts["limit"] += 1
            continue
        stop = l if side > 0 else h
        # expected: in at the signal close, the plan's target/stop, from the next candle on
        e_tgt = _target(r, side, c, level)
        ej, epx, ereason = _walk(bars, i + 1, side, c, e_tgt, stop, sq, 0.0, False)
        # actual: MARKET at the next candle's open (+ slippage), target re-measured from the fill
        fo = bars[i + 1][1]
        fill = fo * (1 + side * slip)
        a_tgt = _target(r, side, fill, level)
        if (side > 0 and (fo <= stop or fo >= a_tgt)) or (side < 0 and (fo >= stop or fo <= a_tgt)) \
                or bars[i + 1][5] >= sq:
            counts["no_room"] += 1                       # the open already ran past the stop or the target
            continue
        aj, apx, areason = _walk(bars, i + 1, side, fill, a_tgt, stop, sq, slip, True)
        counts["taken"] += 1
        exit_ts, e_exit_ts = bars[aj][0], bars[ej][0]      # the candle the exit happened in
        trades.append({
            "side": side, "level": level, "signal_ts": ts, "signal_open": o, "signal_high": h, "signal_low": l,
            "signal_close": c, "stop": stop,
            "exp_entry": c, "exp_entry_ts": ts, "exp_target": e_tgt,
            "exp_exit_ts": e_exit_ts, "exp_exit": epx, "exp_reason": ereason, "exp_points": side * (epx - c),
            "fill": fill, "fill_ts": bars[i + 1][0], "target": a_tgt,
            "exit_ts": exit_ts, "exit": apx, "reason": areason, "points": side * (apx - fill),
        })
        free_from = aj                                     # E3: one trade at a time (a signal on the exit candle may enter)
    return trades, counts


# ---------------- money (1 ATM option lot, as the simulated broker models it) ----------------
def _money(t: dict, ins, lots: int) -> dict:
    qty = ins.lot_size * lots
    long_ = t["side"] > 0
    p_in = round_tick(ins.premium)
    p_out = round_tick(ins.option_premium(t["fill"], t["exit"], long_))
    day = t["fill_ts"].date()
    ch = order_charges("options", "MIS", "BUY", qty, p_in, day) + order_charges("options", "MIS", "SELL", qty, p_out, day)
    gross = max((p_out - p_in) * qty, -p_in * qty)
    return {"qty": qty, "premium_in": p_in, "premium_out": p_out, "gross": round(gross, 2),
            "charges": ch.total, "net": round(gross - ch.total, 2),
            "option": ins.option_name(t["fill"], long_)}


def _stats(df: pd.DataFrame) -> dict:
    if df.empty:
        return {"trades": 0}
    tgt = df["reason"] == "target"
    etgt = df["exp_reason"] == "target"
    return {
        "trades": int(len(df)),
        "success_pct": round(float(tgt.mean() * 100), 1),            # actual: target reached
        "win_pct": round(float((df["net"] > 0).mean() * 100), 1),     # actual: made money after charges
        "points": round(float(df["points"].sum()), 1),
        "gross": round(float(df["gross"].sum()), 2), "charges": round(float(df["charges"].sum()), 2),
        "net": round(float(df["net"].sum()), 2),
        "exp_success_pct": round(float(etgt.mean() * 100), 1),        # expected (in at the signal close)
        "exp_points": round(float(df["exp_points"].sum()), 1),
        "same_outcome_pct": round(float((tgt == etgt).mean() * 100), 1),
        "avg_slip_pts": round(float((df["side"] * (df["fill"] - df["exp_entry"])).mean()), 2),
        "stops": int((df["reason"] == "stop").sum()), "squareoffs": int(df["reason"].str.startswith(("square", "day")).sum()),
    }


def backtest(r: E1Rules, start: str, end: str, symbol: str = "NIFTY", capital: float = 500000.0, progress=None) -> dict:
    ins = instruments.contract(symbol, "OPT")
    lines = opening_lines(symbol, start, end)
    rows, counts, coverage, days_seen = [], {}, {}, []
    for src in DATASETS[r.data]:
        bars = load_5m(src, start, end, symbol)
        cov = {"days_5m": 0, "days_traded": 0, "no_1m": 0, "doji": 0, "first": None, "last": None}
        if bars.empty:
            coverage[src] = cov
            continue
        groups = list(bars.groupby(bars["ts"].dt.date))
        cov.update(days_5m=len(groups), first=groups[0][0].isoformat(), last=groups[-1][0].isoformat())
        for di, (day, g) in enumerate(groups):
            if progress and di % 25 == 0:
                progress(di, len(groups), f"{SOURCES[src]} · {day}")
            ol = lines.get(day)
            if ol is None:
                cov["no_1m"] += 1
                continue
            if ol["line"] is None:
                cov["doji"] += 1
                continue
            cov["days_traded"] += 1
            days_seen.append((day, src))
            trades, c = run_day(g.reset_index(drop=True), ol["line"], r)
            for k, v in c.items():
                counts[k] = counts.get(k, 0) + v
            for t in trades:
                t.update(_money(t, ins, r.lots), source=src, line=ol["line"], day=day.isoformat())
                rows.append(t)
        coverage[src] = cov
    df = pd.DataFrame(rows)
    if not df.empty:
        df = df.sort_values("fill_ts").reset_index(drop=True)
    by_year = []
    if not df.empty:
        for y, g in df.groupby(df["fill_ts"].dt.year):
            by_year.append({"key": str(y), **_stats(g)})
    by_source = [{"key": SOURCES[s], **_stats(df[df["source"] == s])} for s in DATASETS[r.data]] if not df.empty else []
    by_side = [{"key": k, **_stats(df[df["side"] == s])} for s, k in ((1, "Buys (CE)"), (-1, "Sells (PE)"))] if not df.empty else []
    report = {"rules": asdict(r), "totals": _stats(df), "by_year": by_year, "by_source": by_source, "by_side": by_side,
              "counts": counts, "coverage": coverage, "sources": {s: SOURCES[s] for s in DATASETS[r.data]}}
    return {"df": df, "report": report, "days": sorted(days_seen)}


# ---------------- as a Lab run ----------------
def trades_frame(df: pd.DataFrame, symbol: str = "NIFTY") -> pd.DataFrame:
    """The standard run trade table (Results / Dashboard) plus the expected-vs-actual columns."""
    if df.empty:
        return pd.DataFrame(columns=["symbol", "direction", "qty", "entry_ts", "entry_price", "exit_ts", "exit_price",
                                     "gross", "charges", "net", "exit_reason", "entry_tag"])
    iso = lambda s: pd.to_datetime(s).map(lambda x: x.isoformat())
    out = pd.DataFrame({
        "symbol": symbol, "direction": np.where(df["side"] > 0, "LONG", "SHORT"), "qty": df["qty"],
        "entry_ts": iso(df["fill_ts"]), "entry_price": df["fill"].round(2),
        "exit_ts": iso(df["exit_ts"]), "exit_price": df["exit"].round(2),
        "gross": df["gross"], "charges": df["charges"], "net": df["net"],
        "exit_reason": df["reason"], "entry_tag": "E1 5m",
        "option": df["option"], "premium_in": df["premium_in"], "premium_out": df["premium_out"],
        "session": "day", "session_label": "Full day", "source": df["source"].map(SOURCES),
        "signal_ts": iso(df["signal_ts"]), "signal_close": df["signal_close"].round(2), "level": df["level"].round(2),
        "line": df["line"].round(2), "target": df["target"].round(2), "stop": df["stop"].round(2),
        "points": df["points"].round(2),
        "exp_entry": df["exp_entry"].round(2), "exp_target": df["exp_target"].round(2),
        "exp_exit_ts": iso(df["exp_exit_ts"]), "exp_exit": df["exp_exit"].round(2), "exp_reason": df["exp_reason"],
        "exp_points": df["exp_points"].round(2),
    })
    return out


def equity_frame(trades: pd.DataFrame, days: list, capital: float) -> pd.DataFrame:
    """Equity at each trade exit and at every traded day's close."""
    pts = [(pd.Timestamp(d) + pd.Timedelta(hours=15, minutes=30), 0.0) for d, _ in days]
    pts += [(pd.Timestamp(t), float(n)) for t, n in zip(trades.get("exit_ts", []), trades.get("net", []))]
    if not pts:
        return pd.DataFrame({"ts": pd.to_datetime([]), "equity": np.array([], dtype="float64")})
    e = pd.DataFrame(pts, columns=["ts", "pnl"]).sort_values("ts", kind="stable")
    e["equity"] = capital + e["pnl"].cumsum()
    return e[["ts", "equity"]].reset_index(drop=True)
