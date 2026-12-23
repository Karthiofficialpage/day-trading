"""Event-driven backtester: strategies place orders through the simulated broker, minute by minute."""
from __future__ import annotations

import datetime as dt
import json
import math
import uuid
from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd

from . import instruments
from .broker.sim import SimBroker
from .config import RUNS_DIR
from .data.store import load_bars, read_meta
from .indicators import atr
from .nse_calendar import holiday_reason
from .sessions import TIMEFRAMES, parse_sessions, resample, session_index
from .strategy import make

WARMUP_DAYS = 10


@dataclass
class BacktestConfig:
    symbols: list[str]
    strategy: str = "orb"
    params: dict = field(default_factory=dict)
    timeframe: str = "5m"
    start: str = "2026-01-01"
    end: str = dt.date.today().isoformat()
    sessions: str = "09:15-11:15,12:15-14:15"
    capital: float = 100000.0
    sizing: str = "risk_pct"         # risk_pct | fixed_qty | capital_pct
    sizing_value: float = 1.0        # 1% risk | N shares/lots | % of capital as margin
    product: str = "MIS"
    slippage_pct: float = 0.01
    flat_at_session_end: bool = True
    squareoff_time: str = "15:20"
    bars: str = "1m"                 # 1m: our 1-minute store | 5m: TradingView's 5-minute bars (data/bars_5m)
    contract: str = "OPT"            # OPT: ATM options (default, user 2026-12-05) | FUT (lots) | UNITS (single units, equity MIS rules)
    name: str = ""


def _minute(ts: pd.Timestamp) -> int:
    return ts.hour * 60 + ts.minute


class Backtest:
    def __init__(self, cfg: BacktestConfig, progress=None):
        self.cfg = cfg
        self.progress = progress
        self.strategy = make(cfg.strategy, cfg.params)
        self.sessions = parse_sessions(cfg.sessions)
        self.bm = 5 if cfg.bars == "5m" else 1            # minutes per stored bar
        self.tf_min = max(TIMEFRAMES[cfg.timeframe], self.bm)
        h, m = cfg.squareoff_time.split(":")
        self.squareoff_min = int(h) * 60 + int(m)
        self.broker = SimBroker(cfg.capital, cfg.slippage_pct, contract=cfg.contract)
        self.decisions: dict[str, dict[pd.Timestamp, tuple]] = {}
        self.pending_entry: dict[str, dict] = {}
        self.session_trades: dict[tuple, int] = {}
        self.skipped = {"no_qty": 0, "margin": 0}
        self.sources: dict[str, set] = {}

    # ----- data prep -----
    def _prepare(self) -> dict[str, pd.DataFrame]:
        start = pd.Timestamp(self.cfg.start) - pd.Timedelta(days=WARMUP_DAYS * 7 // 5 + 4)
        out = {}
        for sym in self.cfg.symbols:
            instruments.get(sym)
            bars = load_bars(sym, start.date(), self.cfg.end, tf=self.cfg.bars)
            if bars.empty:
                continue
            months = read_meta(sym, self.cfg.bars)["months"]
            self.sources[sym] = {months.get(m, "?") for m in bars["ts"].dt.strftime("%Y-%m").unique()}
            tf = resample(bars, self.tf_min)
            tf["atr"] = atr(tf, 14)
            sig = self.strategy.signals(tf)
            sig["atr"] = tf["atr"]
            sig["close"] = tf["close"]
            sig["end_ts"] = tf["end_ts"]
            dec = {}
            for row in sig.itertuples(index=False):   # every bar: trailing stops need ATR too
                dec[row.end_ts] = (int(row.signal), row.stop_price, row.atr, row.close)
            self.decisions[sym] = dec
            out[sym] = bars[bars["ts"] >= pd.Timestamp(self.cfg.start)]
        return out

    # ----- sizing -----
    def _qty(self, sym: str, price: float, stop_dist: float) -> int:
        ins = self.broker.ins(sym)
        b = self.broker
        unit = ins.unit_margin(price, self.cfg.product)       # money one unit blocks (options: premium)
        mode, v = self.cfg.sizing, self.cfg.sizing_value
        if mode == "fixed_qty":
            qty = int(v) * (ins.lot_size if ins.is_index else 1)
        elif mode == "capital_pct":
            qty = int((b.equity() * v / 100) / unit)
        else:  # risk_pct
            qty = int((b.equity() * v / 100) / (max(stop_dist, ins.tick) * ins.point_value))
        afford = int(max(b.available(), 0) / unit) if unit > 0 else 0
        if qty > afford:
            self.skipped["margin"] += 1 if afford < ins.lot_size else 0
            qty = afford
        qty -= qty % ins.lot_size
        return max(qty, 0)

    def _stop_dist(self, sig_stop, atr_v, close) -> float:
        p = self.strategy.params
        atr_v = atr_v if atr_v and not math.isnan(atr_v) else close * 0.005
        if p["stop_mode"] == "percent":
            return close * p["stop_pct"] / 100
        if p["stop_mode"] == "signal" and sig_stop is not None and not math.isnan(sig_stop):
            d = abs(close - sig_stop)
            if d > 0:
                return d
        return atr_v * p["stop_atr"]

    # ----- main loop -----
    def run(self) -> dict:
        if self.strategy.key == "e1_5m":
            return self._run_e1_5m()
        if hasattr(self.strategy, "rules"):
            return self._run_trader()
        data = self._prepare()
        b = self.broker
        eq_ts, eq_val = [], []
        if not data:
            raise ValueError("No bars for the chosen symbols/date range. Download data first (Data page).")
        by_day: dict[pd.Timestamp, dict[str, pd.DataFrame]] = {}
        for sym, df in data.items():
            for day, g in df.groupby(df["ts"].dt.normalize()):
                by_day.setdefault(day, {})[sym] = g
        days = sorted(by_day)
        p = self.strategy.params
        for di, day in enumerate(days):
            if self.progress and di % 5 == 0:
                self.progress(di, len(days), day.date().isoformat())
            rows = {s: dict(zip(g["ts"], g[["open", "high", "low", "close"]].itertuples(index=False, name=None)))
                    for s, g in by_day[day].items()}
            minutes = sorted(set().union(*[r.keys() for r in rows.values()]))
            last_ts = minutes[-1]
            for ts in minutes:
                m = _minute(ts)
                b.now = ts
                for sym, r in rows.items():
                    bar = r.get(ts)
                    if bar is None:
                        continue
                    for f in b.process_bar(sym, ts, *bar):
                        if f.tag == "entry":
                            self._on_entry_fill(sym, f)
                b.now = ts + pd.Timedelta(minutes=self.bm)
                close_min = m + self.bm
                for sym, r in rows.items():
                    bar = r.get(ts)
                    if bar is None:
                        continue
                    pos = b.net_qty(sym)
                    # time exits
                    if pos and self.cfg.flat_at_session_end:
                        si = session_index(self.sessions, m)
                        if si is not None and close_min >= self.sessions[si].end:
                            b.square_off(sym, b.now, bar[3], reason="session end", products=(self.cfg.product,))
                            continue
                    if pos and close_min >= self.squareoff_min and self.cfg.product == "MIS":
                        b.square_off(sym, b.now, bar[3], reason="auto square-off 15:20")
                        continue
                    dec = self.decisions.get(sym, {}).get(ts)
                    if dec is None:
                        continue
                    signal, sig_stop, atr_v, close = dec
                    if pos and p["trail_atr"] > 0 and atr_v and not math.isnan(atr_v):
                        self._trail(sym, pos, close, atr_v)
                    if signal and not pos and sym not in self.pending_entry:
                        self._maybe_enter(sym, signal, sig_stop, atr_v, close, ts, close_min)
                eq_ts.append(ts)
                eq_val.append(b.equity())
            # end of day safety: nothing intraday survives the day
            for sym in list(rows):
                if b.net_qty(sym) and self.cfg.product == "MIS":
                    b.square_off(sym, last_ts + pd.Timedelta(minutes=self.bm), reason="end of data")
                for o in list(b.orders.values()):
                    if o.symbol == sym and o.status in ("OPEN", "TRIGGER PENDING"):
                        b.cancel_order(o.id, "end of day")
                self.pending_entry.pop(sym, None)
            if eq_val:
                eq_val[-1] = b.equity()
        return self._result(eq_ts, eq_val, days)

    def _run_trader(self) -> dict:
        """Strategies with their own rule engine (opening lines): a Trader per symbol places the orders."""
        from .opening_lines import Trader
        b = self.broker
        rules = self.strategy.rules()
        rules.product = self.cfg.product
        rules.bar = self.bm
        # size comes from the Lab's Capital & sizing card: fixed lots/units, otherwise as many as margin allows
        if self.cfg.sizing == "fixed_qty":
            rules.size, rules.lots = "fixed", max(1, int(self.cfg.sizing_value))
        else:
            rules.size = "max"
        eq_ts, eq_val, days = [], [], []
        start = pd.Timestamp(self.cfg.start)
        for sym in self.cfg.symbols:
            instruments.get(sym)
            bars = load_bars(sym, (start - pd.Timedelta(days=5)).date(), self.cfg.end, tf=self.cfg.bars)
            if bars.empty:
                continue
            months = read_meta(sym, self.cfg.bars)["months"]
            self.sources[sym] = {months.get(m, "?") for m in bars["ts"].dt.strftime("%Y-%m").unique()}
            sessions = None if self.cfg.sessions in ("", "all", "full", None) else self.sessions
            t = Trader(b, sym, rules, sessions=sessions, flat_at_session_end=self.cfg.flat_at_session_end)
            t.warm(bars[bars["ts"] < start])
            live = bars[bars["ts"] >= start]
            day_groups = list(live.groupby(live["ts"].dt.normalize()))
            for di, (day, g) in enumerate(day_groups):
                if self.progress and di % 5 == 0:
                    self.progress(di, len(day_groups), day.date().isoformat())
                days.append(day)
                for row in g.itertuples(index=False):
                    bar = (row.open, row.high, row.low, row.close)
                    b.now = row.ts
                    fills = b.process_bar(sym, row.ts, *bar)
                    t.on_bar(row.ts, bar, fills)
                    eq_ts.append(row.ts)
                    eq_val.append(b.equity())
                last = g["ts"].iloc[-1] + pd.Timedelta(minutes=self.bm)
                if b.has_open(sym):
                    b.square_off(sym, last, reason="end of data")
                for o in list(b.orders.values()):
                    if o.symbol == sym and o.status in ("OPEN", "TRIGGER PENDING"):
                        b.cancel_order(o.id, "end of day")
                if eq_val:
                    eq_val[-1] = b.equity()
            from .opening_lines import grade, prediction_stats
            self.skipped = {"signals": len(t.signals),
                            "skipped": sum(1 for s in t.signals if s["status"] == "skipped")}
            self.predictions = prediction_stats(grade(t.signals, live, rules))
        if not days:
            raise ValueError("No bars for the chosen symbols/date range. Add a CSV on the Data page.")
        days = sorted(set(days))
        res = self._result(eq_ts, eq_val, days)
        res["summary"]["predictions"] = getattr(self, "predictions", None)
        return res

    def _run_e1_5m(self) -> dict:
        """E1 on 5-minute candles: nselab/e1_5m.py walks each day; saved as a normal run plus its report."""
        from . import e1_5m
        from .metrics import summarize
        lots = max(1, int(self.cfg.sizing_value)) if self.cfg.sizing == "fixed_qty" else 1
        rules = self.strategy.e1_rules(lots=lots, slippage_pct=self.cfg.slippage_pct)
        sym = self.cfg.symbols[0]
        out = e1_5m.backtest(rules, self.cfg.start, self.cfg.end, sym, self.cfg.capital, self.progress)
        if not out["days"]:
            raise ValueError("No 5-minute days with 1-minute opening candles in this date range.")
        trades = e1_5m.trades_frame(out["df"], sym)
        equity = e1_5m.equity_frame(trades, out["days"], self.cfg.capital)
        self.cfg.contract, self.cfg.bars, self.cfg.timeframe, self.cfg.sessions = "OPT", "5m", "5m", "all"
        summary = summarize(trades, equity, self.cfg.capital)
        days = [pd.Timestamp(d) for d, _ in out["days"]]
        summary.update({"days": len(days), "first_day": days[0].date().isoformat(), "last_day": days[-1].date().isoformat(),
                        "skipped_signals": out["report"]["counts"], "e1_5m": out["report"]})
        return {"config": asdict(self.cfg), "strategy": self.strategy.describe() | {"params": self.strategy.params},
                "summary": summary, "trades": trades, "equity": equity, "orders": [],
                "data_sources": {sym: sorted(out["report"]["sources"].values())}, "synthetic_symbols": [], "plots": []}

    def _maybe_enter(self, sym, signal, sig_stop, atr_v, close, ts, close_min):
        p = self.strategy.params
        if (p["direction"] == "long" and signal < 0) or (p["direction"] == "short" and signal > 0):
            return
        si = session_index(self.sessions, close_min)
        if si is None or close_min >= self.squareoff_min:
            return
        key = (sym, ts.date(), si)
        if self.session_trades.get(key, 0) >= p["max_trades_per_session"]:
            return
        dist = self._stop_dist(sig_stop, atr_v, close)
        qty = self._qty(sym, close, dist)
        if qty <= 0:
            self.skipped["no_qty"] += 1
            return
        side = "BUY" if signal > 0 else "SELL"
        sess = self.sessions[si]
        o = self.broker.place_order(sym, side, qty, "MARKET", self.cfg.product, tag="entry", meta={
            "trade_meta": {"strategy": self.strategy.key, "session": sess.name, "session_label": sess.label,
                           "signal_ts": ts.isoformat(), "planned_risk": round(dist * qty, 2)}})
        if o.status == "REJECTED":
            self.skipped["margin"] += 1
            return
        self.session_trades[key] = self.session_trades.get(key, 0) + 1
        self.pending_entry[sym] = {"dist": dist, "order": o.id}

    def _on_entry_fill(self, sym, f):
        info = self.pending_entry.pop(sym, None)
        if not info:
            return
        p = self.strategy.params
        dist = info["dist"]
        long_ = f.side == "BUY"
        exit_side = "SELL" if long_ else "BUY"
        oco = self.broker.new_oco()
        stop_px = f.price - dist if long_ else f.price + dist
        self.broker.ltp[sym] = f.price
        self.broker.place_order(sym, exit_side, f.qty, "SL-M", self.cfg.product, trigger=stop_px, tag="stop", oco=oco)
        if p["target_r"] > 0:
            tgt = f.price + dist * p["target_r"] if long_ else f.price - dist * p["target_r"]
            self.broker.place_order(sym, exit_side, f.qty, "LIMIT", self.cfg.product, price=tgt, tag="target", oco=oco)

    def _trail(self, sym, pos, close, atr_v):
        trail = self.strategy.params["trail_atr"] * atr_v
        for o in self.broker.orders.values():
            if o.symbol == sym and o.tag in ("stop", "trailing stop") and o.status == "TRIGGER PENDING":
                new = close - trail if pos > 0 else close + trail
                if (pos > 0 and new > o.trigger and new < close) or (pos < 0 and new < o.trigger and new > close):
                    self.broker.modify_order(o.id, trigger=new)
                    o.tag = "trailing stop"

    # ----- results -----
    def _result(self, eq_ts, eq_val, days) -> dict:
        from .metrics import summarize
        b = self.broker
        trades = pd.DataFrame([t.as_dict() for t in b.trades])
        equity = pd.DataFrame({"ts": pd.to_datetime(eq_ts), "equity": np.array(eq_val, dtype="float64")})
        synthetic = sorted(s for s, src in self.sources.items() if "synthetic" in src)
        summary = summarize(trades, equity, self.cfg.capital)
        summary.update({"skipped_signals": self.skipped, "days": len(days),
                        "first_day": days[0].date().isoformat() if days else None,
                        "last_day": days[-1].date().isoformat() if days else None})
        return {"config": asdict(self.cfg), "strategy": self.strategy.describe() | {"params": self.strategy.params},
                "summary": summary, "trades": trades, "equity": equity, "orders": b.orders_view(),
                "data_sources": {s: sorted(v) for s, v in self.sources.items()}, "synthetic_symbols": synthetic,
                "plots": self.strategy.plots()}


def save_run(res: dict) -> str:
    rid = dt.datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    d = RUNS_DIR / rid
    d.mkdir(parents=True)
    res["trades"].to_parquet(d / "trades.parquet", index=False)
    res["equity"].to_parquet(d / "equity.parquet", index=False)
    meta = {k: v for k, v in res.items() if k not in ("trades", "equity", "orders")}
    meta["id"] = rid
    meta["created"] = dt.datetime.now().isoformat(timespec="seconds")
    (d / "meta.json").write_text(json.dumps(meta, indent=1, default=str))
    (d / "orders.json").write_text(json.dumps(res["orders"], default=str))
    return rid


def run_backtest(cfg: BacktestConfig, progress=None) -> str:
    return save_run(Backtest(cfg, progress).run())


__all__ = ["BacktestConfig", "Backtest", "run_backtest", "save_run", "holiday_reason"]
