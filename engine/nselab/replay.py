"""Market replay: steps through a historical day minute by minute so you can trade it by hand
through the simulated broker (Kite-style screen in the web UI).

A day with no 1-minute bars but TradingView 5-minute bars (data/bars_5m, e.g. June-September 2026)
replays 5 minutes per step, and the strategy runs in its 5-minute mode (Rules.bar = 5)."""
from __future__ import annotations

import asyncio
import copy
import datetime as dt

import pandas as pd

from . import instruments
from .broker.sim import SimBroker
from .data.store import load_bars, symbols_with_data
from .nse_calendar import CLOSE_MIN, OPEN_MIN


class ReplaySession:
    def __init__(self, day: dt.date, capital: float, broker: SimBroker | None = None, squareoff: str = "15:20",
                 contract: str = "FUT"):
        self.day = day
        self.broker = broker or SimBroker(capital, contract=contract)
        h, m = squareoff.split(":")
        self.squareoff_min = int(h) * 60 + int(m)
        self.bars: dict[str, dict[pd.Timestamp, tuple]] = {}
        self.prev_close: dict[str, float] = {}
        self.day_open: dict[str, float] = {}
        self.hi: dict[str, float] = {}
        self.lo: dict[str, float] = {}
        self.bm = 1                       # minutes per bar: 1, or 5 on a TradingView 5-minute day
        self._load_day(day)
        if not self.bars:
            self.bm = 5
            self._load_day(day)
        if not self.bars:
            raise ValueError(f"No bars on {day}. Pick a day you have data for.")
        self.minute = OPEN_MIN            # next bar to play (minute of day)
        self.playing = False
        self.speed = 60.0                 # replay seconds per real second (60 = 1 bar/sec)
        self.events: list[dict] = []
        self.equity_ts: list[pd.Timestamp] = []
        self.equity_val: list[float] = []
        self.practice: dict | None = None   # practice account day: {"day_id", "date", "cash_before"}
        self.broker.on_event = lambda kind, p: self._on_event(kind, p)
        self.broker.now = self.ts(self.minute)
        self.auto = None                  # opening_lines.Trader when auto-trading is on
        self.auto_rules: dict | None = None
        self.rules: dict = {}             # the chart's strategy rules
        self.shadow = None                # the same rules running live, without touching the account
        self.saved_n = 0                  # trades already saved to Results
        self.snaps: dict[int, tuple] = {}   # minute -> state just before that bar played (for going back)
        self.reversing = False            # playing backwards
        self._build_shadow()

    @property
    def tf(self) -> str:
        return "5m" if self.bm == 5 else "1m"

    def _rules(self, rules: dict | None):
        from .opening_lines import Rules
        return Rules.from_dict({**(rules or {}), "bar": self.bm})

    def _load_day(self, day: dt.date) -> None:
        for sym in symbols_with_data(self.tf):
            try:
                instruments.get(sym)
            except KeyError:
                continue
            df = load_bars(sym, day - dt.timedelta(days=10), day, tf=self.tf)
            if df.empty:
                continue
            today = df[df["ts"].dt.date == day]
            before = df[df["ts"].dt.date < day]
            if today.empty:
                continue
            self.bars[sym] = dict(zip(today["ts"], today[["open", "high", "low", "close", "volume"]]
                                      .itertuples(index=False, name=None)))
            self.prev_close[sym] = float(before["close"].iloc[-1]) if not before.empty else float(today["open"].iloc[0])
            self.day_open[sym] = float(today["open"].iloc[0])
            self.broker.mark(sym, self.prev_close[sym])

    def _on_event(self, kind: str, p: dict) -> None:
        self.events.append({"kind": kind, **p})
        if self.practice and kind in ("order", "trade"):
            from . import practice
            practice.record(self.practice["day_id"], kind, p)

    def close_practice(self) -> dict | None:
        """Square off anything still open and settle the practice day into the account."""
        if not self.practice:
            return None
        from . import practice
        b = self.broker
        b.square_off(None, b.now, reason="practice day end", products=("MIS", "NRML", "CNC"))
        day = practice.close_day(self.practice["day_id"], b.funds())
        self.practice = None
        return day

    def set_auto(self, rules: dict | None, symbol: str = "NIFTY") -> None:
        """Switch the strategy's automatic orders on (rules) or off (None) mid-replay."""
        from .opening_lines import Trader
        if rules is None:
            self.auto, self.auto_rules = None, None
            return
        if self.auto is not None and self.auto.symbol == symbol and self.auto_rules == self._rules(rules).as_dict():
            return
        # Testing mode (user, 2026-12-05): the account follows the rules as if they had run from the
        # start of this replay, so the orders always match the signals. Go back to the start, switch the
        # rules on and play the bars again up to the clock. Orders placed by hand this replay are dropped.
        now, start = self.minute, self.earliest
        if now > start:
            self.rewind_to(start)
        t = Trader(self.broker, symbol, self._rules(rules))
        t.warm(self.history(symbol))   # earlier days too: the previous close and yesterday's value area
        self.auto, self.auto_rules = t, self._rules(rules).as_dict()
        self.set_rules(rules, symbol)
        while self.minute < now and not self.finished:
            self.step()
        self.events.clear()

    # ---------- strategy, live ----------
    def _build_shadow(self, symbol: str = "NIFTY") -> None:
        """Run the rules minute by minute alongside the replay, in their own paper account, so the chart
        shows exactly what they would have done live: signals appear only when a candle closes."""
        from .opening_lines import Trader
        if symbol not in self.bars:
            return
        b = SimBroker(self.broker.opening_capital, contract=self.broker.contract)
        t = Trader(b, symbol, self._rules(self.rules))
        hist = self.history(symbol)
        t.warm(hist[hist["ts"].dt.date < self.day])           # earlier days: only last close and no trades
        for row in hist[hist["ts"].dt.date == self.day].itertuples(index=False):   # today so far, bar by bar
            bar = (row.open, row.high, row.low, row.close)
            b.now = row.ts
            t.on_bar(row.ts, bar, b.process_bar(symbol, row.ts, *bar))
        self.shadow = t

    def set_rules(self, rules: dict, symbol: str = "NIFTY") -> None:
        if rules != self.rules:
            self.rules = dict(rules)
            self._build_shadow(symbol)

    def live_plan(self, symbol: str = "NIFTY") -> dict:
        """Signals and trades of today only, as they happened up to the replay clock."""
        from .opening_lines import grade, prediction_stats, trades_view
        t = self.auto if self.auto and self.auto.symbol == symbol else self.shadow
        if t is None:
            return {"signals": [], "trades": [], "predictions": None, "source": None}
        hist = self.history(symbol, days_back=0)
        today = hist[hist["ts"].dt.date == self.day]
        last = float(today["close"].iloc[-1]) if not today.empty else None
        sigs = [dict(x) for x in t.signals if x["closed_at"][:10] == self.day.isoformat()]
        sigs = grade(sigs, today, t.r, live=True)
        return {"signals": sigs, "trades": trades_view(t.b, symbol, last, self.day), "predictions": prediction_stats(sigs),
                "sr_zones": t.sr_view(), "source": "auto" if t is self.auto else "rules"}

    def ts(self, minute: int) -> pd.Timestamp:
        return pd.Timestamp(self.day) + pd.Timedelta(minutes=minute)

    @property
    def finished(self) -> bool:
        return self.minute >= CLOSE_MIN

    # ---------- going back (media-player style) ----------
    def _snap(self) -> None:
        """Remember the account and strategy state before the bar at self.minute plays."""
        self.snaps[self.minute] = copy.deepcopy((self.broker, self.auto, self.shadow, self.hi, self.lo, self.rules)) + \
            (len(self.equity_ts),)

    @property
    def earliest(self) -> int:
        """The furthest back the replay can go today."""
        return min(self.snaps) if self.snaps else self.minute

    def rewind_to(self, minute: int) -> dict:
        """Go back to the moment before bar `minute` played: orders, fills, positions and P&L after it are
        undone, as if the replay had been paused there."""
        minute = OPEN_MIN + (minute - OPEN_MIN) // self.bm * self.bm      # the bar that minute belongs to
        target = max(self.earliest, min(minute, self.minute))
        if target < self.minute and target in self.snaps:
            b, auto, shadow, hi, lo, rules, n = copy.deepcopy(self.snaps[target])
            b.on_event = lambda kind, p: self._on_event(kind, p)
            self.broker, self.auto, self.shadow, self.hi, self.lo, self.rules = b, auto, shadow, hi, lo, rules
            del self.equity_ts[n:], self.equity_val[n:]
            self.minute = target
            self.broker.now = self.ts(target)
            self.snaps = {m: v for m, v in self.snaps.items() if m <= target}
            self.saved_n = min(self.saved_n, len(self.broker.trades))
        self.events.clear()
        return self.tick(False)

    def back(self, n: int = 1) -> dict:
        return self.rewind_to(self.minute - max(self.bm, n))          # n minutes (at least one bar)

    def step(self) -> dict:
        """Play one bar (1 minute, or 5 on a TradingView 5-minute day) for every symbol."""
        if self.finished:
            self.playing = False
            return self.tick(True)
        self._snap()
        ts = self.ts(self.minute)
        b = self.broker
        b.now = ts
        new_bars = {}
        for sym, rows in self.bars.items():
            bar = rows.get(ts)
            if bar is None:
                continue
            o, h, l, c, v = bar
            fills = b.process_bar(sym, ts, o, h, l, c)
            if self.auto and self.auto.symbol == sym:
                self.auto.on_bar(ts, (o, h, l, c), fills)
                b.now = ts
            if self.shadow and self.shadow.symbol == sym:
                sb = self.shadow.b
                sb.now = ts
                self.shadow.on_bar(ts, (o, h, l, c), sb.process_bar(sym, ts, o, h, l, c))
            self.hi[sym] = max(self.hi.get(sym, h), h)
            self.lo[sym] = min(self.lo.get(sym, l), l)
            new_bars[sym] = {"time": _t(ts), "open": round(o, 2), "high": round(h, 2), "low": round(l, 2),
                             "close": round(c, 2), "volume": int(v)}
        self.minute += self.bm
        b.now = self.ts(self.minute)
        if self.minute >= self.squareoff_min:
            if any(p.qty for (s, prod), p in b.positions.items() if prod == "MIS") or \
                    any(o.status in ("OPEN", "TRIGGER PENDING") and o.product == "MIS" for o in b.orders.values()):
                b.square_off(None, b.now, reason="auto square-off 15:20")
        self.equity_ts.append(ts)
        self.equity_val.append(b.equity())
        if self.finished and self.practice:          # the close: settle the practice day into the account
            day = self.close_practice()
            self.events.append({"kind": "practice", "status": "closed", **(day or {})})
        return self.tick(False, new_bars)

    def fast_forward(self, hhmm: str) -> None:
        """Play silently up to HH:MM (bar replay starting point); bars before it become history."""
        h, m = hhmm.split(":")
        target = max(OPEN_MIN, min(CLOSE_MIN, int(h) * 60 + int(m)))
        while self.minute < target and not self.finished:
            self.step()
        self.events.clear()

    def quotes(self) -> dict:
        out = {}
        for sym in self.bars:
            ltp = self.broker.ltp.get(sym, self.prev_close[sym])
            pc = self.prev_close[sym]
            started = self.minute > OPEN_MIN
            out[sym] = {"ltp": round(ltp, 2), "prev_close": round(pc, 2), "change": round(ltp - pc, 2),
                        "change_pct": round((ltp - pc) / pc * 100, 2) if pc else 0,
                        "open": self.day_open[sym] if started else None,
                        "high": self.hi.get(sym), "low": self.lo.get(sym)}
        return out

    def tick(self, finished: bool, new_bars: dict | None = None) -> dict:
        ev, self.events = self.events, []
        return {"type": "tick", "date": self.day.isoformat(), "clock": self.ts(self.minute).isoformat(),
                "minute": self.minute, "finished": self.finished or finished, "playing": self.playing,
                "reversing": self.reversing, "earliest": self.earliest,
                "speed": self.speed, "bars": new_bars or {}, "quotes": self.quotes(), "events": ev,
                "orders": self.broker.orders_view(), "positions": self.broker.positions_view(),
                "funds": self.broker.funds(), "trades": [t.as_dict() for t in self.broker.trades],
                "auto": self.auto.r.as_dict() if self.auto else None, "practice": self.practice,
                "bar_minutes": self.bm,
                "contract": {sym: self.broker.ins(sym).as_dict() for sym in self.bars}}

    def history(self, symbol: str, days_back: int = 3) -> pd.DataFrame:
        """Bars up to the replay clock: earlier days in full + today up to now."""
        df = load_bars(symbol, self.day - dt.timedelta(days=days_back + 4), self.day, tf=self.tf)
        return df[df["ts"] < self.ts(self.minute)]


def _t(ts: pd.Timestamp) -> int:
    """Chart time: IST wall clock encoded as a UTC epoch (lightweight-charts shows UTC)."""
    return int(pd.Timestamp(ts).tz_localize("UTC").timestamp())


class ReplayHub:
    """Holds the single replay session and pushes ticks to connected websockets."""

    def __init__(self):
        self.session: ReplaySession | None = None
        self.clients: set = set()
        self.task: asyncio.Task | None = None
        self.rtask: asyncio.Task | None = None

    async def broadcast(self, msg: dict) -> None:
        dead = []
        for ws in list(self.clients):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    async def _loop(self) -> None:
        while self.session and self.session.playing and not self.session.finished:
            await self.broadcast(self.session.step())
            await asyncio.sleep(max(60.0 / self.session.speed, 0.02))
        if self.session:
            self.session.playing = False
            await self.broadcast(self.session.tick(self.session.finished))

    async def _reverse(self) -> None:
        s = self.session
        while s and s is self.session and s.reversing and s.minute > s.earliest:
            await self.broadcast(s.back(1))
            await asyncio.sleep(max(60.0 / s.speed, 0.02))
        if s:
            s.reversing = False
            if s is self.session:
                await self.broadcast(s.tick(s.finished))

    def play(self) -> None:
        if self.session and not self.session.finished:
            self.session.reversing = False
            self.session.playing = True
            if not self.task or self.task.done():
                self.task = asyncio.create_task(self._loop())

    def play_back(self) -> None:
        """Play backwards, a minute at a time at the replay speed, until paused or the start."""
        s = self.session
        if s and s.minute > s.earliest:
            s.playing = False
            s.reversing = True
            if not self.rtask or self.rtask.done():
                self.rtask = asyncio.create_task(self._reverse())

    def pause(self) -> None:
        if self.session:
            self.session.playing = False
            self.session.reversing = False


hub = ReplayHub()
