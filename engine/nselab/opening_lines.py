"""Opening lines: our own strategy's setup rules.

Setup
  Opening combo  - colour of the first two 1-minute candles (09:15 and 09:16): green if the close is
                   above the open, red if below, doji if equal.
  Starting line  - taken from the 1st candle: its Low when the 2nd candle is green
                   (Red -> Green, Green -> Green), its High when the 2nd candle is red
                   (Green -> Red, Red -> Red).
  Doji opening   - if either opening candle is a doji there is no starting line and no trades that day.

Level and range (applied on top of the starting line, see levels())
  Level grid     - a level every `step` points (default 50) above and below the starting line.
  Noise band     - +/- `band` points (default 15) around every level. A close beyond the band is a
                   real move past the level; a close inside it is noise.

Entry, exit, target and stop rules will build on these.
"""
from __future__ import annotations

import pandas as pd

from .nse_calendar import OPEN_MIN

FIRST, SECOND = OPEN_MIN, OPEN_MIN + 1  # 09:15 and 09:16


def colour(o: float, c: float) -> str:
    if c > o:
        return "green"
    if c < o:
        return "red"
    return "doji"


def _candle(row: pd.Series) -> dict:
    return {
        "open": float(row["open"]), "high": float(row["high"]), "low": float(row["low"]), "close": float(row["close"]),
        "colour": colour(float(row["open"]), float(row["close"])),
    }


def day_setup(day: pd.DataFrame) -> dict | None:
    """Setup for one day of 1-minute bars. None until both opening candles exist."""
    mins = day["ts"].dt.hour * 60 + day["ts"].dt.minute
    c1 = day[mins == FIRST]
    c2 = day[mins == SECOND]
    if c1.empty or c2.empty:
        return None
    a, b = _candle(c1.iloc[0]), _candle(c2.iloc[0])
    doji = a["colour"] == "doji" or b["colour"] == "doji"
    if doji:
        start, source = None, None
    elif b["colour"] == "green":
        start, source = a["low"], "low"
    else:
        start, source = a["high"], "high"
    return {
        "date": day["ts"].iloc[0].date().isoformat(),
        "first": a,
        "second": b,
        "combo": f"{a['colour']}_{b['colour']}",
        "doji": doji,
        "start": start,
        "source": source,  # which side of the 1st candle the line came from
    }


def setups(df: pd.DataFrame) -> list[dict]:
    """Setup for every day in a frame of 1-minute bars (ts, open, high, low, close)."""
    if df.empty:
        return []
    out = []
    for _, day in df.groupby(df["ts"].dt.date, sort=True):
        s = day_setup(day)
        if s:
            out.append(s)
    return out


def zone(close: float, start: float, step: float = 50, band: float = 15) -> int | None:
    """Which gap between levels a close sits in (0 = between the starting line and +step).
    None when the close is inside a level's noise band."""
    x = close - start
    k = round(x / step)
    if abs(x - k * step) <= band:
        return None
    return int((x - band) // step)


# ======================================================================================
# Entry / exit rules and the auto-trader
# ======================================================================================
#
# Rule stack, applied in this order on every candle close (so one rule can't silently break another):
#   1. Setup gate     no starting line (doji opening, or opening candles not closed yet)  -> no trades.
#   2. Time gate      entries only between `entry_from` and `entry_until`; MIS square-off at `squareoff`.
#   3. Session gate   (backtests) entries only inside the chosen session windows; optional flat at session end.
#   4. Position gate  with `parallel` (default) a new signal opens another trade alongside the open ones,
#                     each with its own target and stop, up to `max_open` at once (options: same direction
#                     only). Without it, one position at a time: a new signal follows `on_opposite`
#                     (ignore, exit, or exit and reverse); a same-direction signal is ignored.
#   5. Day limit      at most `max_trades` entries per day (0, the default, = no limit).
#   6. No room        skip when the close is already at or past the target (or the stop).
#   7. Near target    (E1) skip when the signal close is already inside the target level's ±band zone.
# Exits are resting orders, like an algo on Kite Connect places them right after the entry fills:
#   target  LIMIT `target_gap` (2) points before the next level in the trade's direction; a wick touching it fills
#   stop    SL-M (or SL with a buffer) at the trigger candle's low (long) / high (short), never more than
#           `stop_max` (25) points from the fill. Other modes: the opposite level, the level's band, points.
# The two are linked one-cancels-other. If a single candle touches both, the stop is assumed first.
#   next close (user's rule, 2026-12-05) the first candle after the entry, on the trade's own candle size
#                   (5m for a 5-minute trade), must not close worse than the signal candle's close: a long
#                   exits if it closes lower, a short if it closes higher. MARKET exit at the next open.
#
# Fills (how Kite would execute it):
#   A candle's close is only known once the candle has finished, so the order goes in after the close
#   as a MARKET order and fills at the next candle's open (plus slippage) - "next_open", the default.
#   "signal_close" fills at the signal candle's close: an ideal, slightly optimistic reference.

from dataclasses import asdict, dataclass, fields  # noqa: E402

from .instruments import round_tick  # noqa: E402
from .value_area import ValueArea, profile  # noqa: E402

TAG_ENTRY, TAG_TARGET, TAG_STOP, TAG_CHECK = "OL entry", "OL target", "OL stop", "OL check"
TAG_NEXT = "OL next close"   # the candle after the entry closed on the wrong side of the signal close


def _hm(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


@dataclass
class Rules:
    # levels
    step: float = 50.0
    band: float = 15.0
    # entry E1: 15-point close past a level
    entry_e1: bool = True
    cross: str = "open"            # open: candle opened on the other side (default; user 2026-12-05 after the
                                   #   2026 backtest: real moves lost ~5,000 pts more) | prev_close | wick
                                   # | move: a real move (the close leaves the band on the far side of a level,
                                   #   from the last real close on the near side) | open_or_move: either
    timeframe: int = 1             # candle size in minutes that the rule reads
    direction: str = "both"        # both | long | short
    # entry V1-V4: value area (see value_area.py), read on its own candle size
    entry_va: bool = False
    va_reject: bool = True         # V1/V2 rejection wick at VAL/VAH
    va_accept: bool = False        # V3 acceptance: trade from the flipped edge
    va_failed: bool = True         # V4 failed breakout back into value
    va_profile: str = "prev_day"   # prev_day: yesterday's profile | developing: today's so far (from 10:15)
    va_pct: float = 70.0
    va_bucket: float = 5.0         # profile row size in points
    va_timeframe: int = 5
    va_hold: int = 2               # closes outside value that make acceptance
    va_target: str = "poc"         # poc: POC (V4: other side of value) | level: next level line
    va_stop_buffer: float = 2.0    # stop this far past the wick
    # exits
    target: str = "next_level"     # next_level | none
    target_fill: str = "touch"     # touch: LIMIT, filled when a wick reaches it | close: a candle must close at/past it
    stop: str = "signal_candle"    # signal_candle (default, user 2026-12-05): the candle that decided the entry -
                                   #   its low for a buy, its high for a sell. Best of the stops in the 2026 backtest.
                                   # | signal_close: that candle's close +/- stop_offset
                                   # | opposite_level | level_band | points (stop_pts from the entry price)
    stop_on: str = "touch"         # touch: SL-M resting in the API, out at the stop price | close: out when a
                                   # candle closes past it (market at the next open; graded at that close)
    stop_offset: float = 10.0      # signal_close stop: this many points past the close (long below, short above)
    stop_max: float = 0.0          # signal_candle stop: never more than this many points from the entry (0 = no cap;
                                   # the 25-point cap lost slightly more in 2026)
    target_gap: float = 2.0        # take profit this many points before the target level (0 = at the level)
    near_target: bool = True       # E1: skip when the signal close is already inside the target level's noise band
    stop_pts: float = 15.0         # for stop = points
    wait_candles: int = 0          # points stop: give the trade this many candles before the stop counts
    check: str = "past_stop"       # at the last waiting candle's close, exit if it is: past_stop | not_in_profit
    hard_stop: str = "opposite_level"  # safety stop while waiting: opposite_level | none
    next_close_exit: bool = True   # exit at market if the first candle after the entry closes worse than the signal
                                   # candle's close (long: lower, short: higher), read on the trade's own candle size
    stop_order: str = "SL-M"       # SL-M | SL
    sl_buffer: float = 5.0         # SL limit price this far past the trigger
    # execution
    fill: str = "next_open"        # next_open | signal_close
    lots: int = 1                  # lots (futures) or units (small size) per trade
    size: str = "fixed"            # fixed: `lots` each time | max: as many as the free margin allows
    product: str = "MIS"
    # gates
    max_trades: int = 0            # 0 = no daily limit (user, 2026-12-05: off for now)
    no_room: bool = True
    on_opposite: str = "ignore"    # ignore | exit | reverse (when parallel trades are off)
    parallel: bool = True          # a new signal may open another trade while one is running (user, 2026-12-05)
    max_open: int = 2              # parallel trades open at once (0 = no limit)
    entry_from: str = "09:17"
    entry_until: str = "15:00"
    squareoff: str = "15:20"

    @classmethod
    def from_dict(cls, d: dict | None) -> "Rules":
        names = {f.name: f.type for f in fields(cls)}
        out = cls()
        for k, v in (d or {}).items():
            if k in names and v is not None:
                cur = getattr(out, k)
                if isinstance(cur, bool):
                    v = v if isinstance(v, bool) else str(v).lower() in ("true", "1", "on")
                setattr(out, k, type(cur)(v))
        return out

    def as_dict(self) -> dict:
        return asdict(self)


_FIRST = object()   # prev_zone before the day's first real close


def real_move(c: float, prev_zone, start: float, r: Rules) -> tuple[bool, float] | None:
    """A close that leaves a level's band on the far side, coming from the last real close's gap between
    levels (or, for the day's first real close, from the starting line). Returns (up, crossed level).
    Mirrors realMoves() on the chart (the ▲/▼ markers)."""
    z = zone(c, start, r.step, r.band)
    if z is None or z == prev_zone:
        return None
    up = z >= 0 if prev_zone is _FIRST or prev_zone is None else z > prev_zone
    k = z if up else z + 1
    return up, start + k * r.step


def entry_signal(o: float, h: float, l: float, c: float, prev_close: float | None, start: float, r: Rules,
                 prev_zone=_FIRST) -> dict | None:
    """E1 on one closed candle. Returns side, crossed level, target and stop, or None.
    prev_zone: the gap between levels of the last real close before this candle (see real_move)."""
    if not r.entry_e1 or c == o:
        return None
    up = c > o
    if (up and r.direction == "short") or (not up and r.direction == "long"):
        return None
    best, via = None, "open"
    if r.cross != "move":
        mode = "open" if r.cross == "open_or_move" else r.cross
        ref = {"open": o, "prev_close": prev_close if prev_close is not None else o, "wick": l if up else h}[mode]
        lo, hi = min(ref, c, l), max(ref, c, h)
        k0, k1 = int((lo - start) // r.step) - 1, int((hi - start) // r.step) + 2
        for k in range(k0, k1):
            L = start + k * r.step
            if up and c >= L + r.band and ref < L:
                best = L if best is None or L > best else best
            if not up and c <= L - r.band and ref > L:
                best = L if best is None or L < best else best
    if best is None and r.cross in ("move", "open_or_move"):
        m = real_move(c, prev_zone, start, r)
        if m and m[0] == up:
            best, via = m[1], "move"
    if best is None:
        return None
    L = best
    d = 1 if up else -1
    target = L + d * r.step if r.target == "next_level" else None
    opposite = L - d * r.step
    if r.stop == "signal_close":
        stop = c - d * r.stop_offset
    elif r.stop == "signal_candle":
        stop = l if up else h
        if r.stop_max and (c - stop) * d > r.stop_max:
            stop = c - d * r.stop_max
    elif r.stop == "points":
        stop = c - d * r.stop_pts            # from the entry (the signal close here; the fill price for trades)
    elif r.stop == "level_band":
        stop = L - d * r.band
    else:
        stop = opposite
    hard = opposite if (r.stop == "points" and r.wait_candles > 0 and r.hard_stop == "opposite_level") else None
    take = None if target is None else target - d * r.target_gap
    why = f"closed {abs(c - L):.1f} pts {'above' if up else 'below'} {L:,.2f} (needs {r.band:g})"
    if via == "move":
        why += ", real move"
    return {"side": "BUY" if up else "SELL", "level": round(L, 2), "target": None if target is None else round(target, 2),
            "take": None if take is None else round(take, 2), "why": why,
            "candle_stop": round(l if up else h, 2), "stop": round(stop, 2), "hard_stop": None if hard is None else round(hard, 2), "close": c,
            "k": int(round((L - start) / r.step)), "via": via}


class Trader:
    """Runs the rule stack for one symbol on top of a SimBroker, the way an algo uses the Kite API:
    place_order(MARKET) after a signal candle closes, then a LIMIT target and an SL-M stop linked OCO.

    Several trades may run at once (parallel). Each is a "leg": its orders carry meta["leg"], so its
    target and stop close only that trade, and the broker books its P&L on its own.

    Call order for every 1-minute bar: broker.process_bar(...) -> trader.on_bar(ts, bar, fills)."""

    def __init__(self, broker, symbol: str, rules: Rules, sessions=None, flat_at_session_end: bool = False,
                 lot_size: int | None = None):
        self.b, self.symbol, self.r = broker, symbol, rules
        self.lot = lot_size or broker.ins(symbol).lot_size
        self.sessions = sessions
        self.flat_at_session_end = flat_at_session_end
        self.day = None
        self.setup: dict | None = None
        self.minute_bars: list[tuple] = []      # today's 1m bars (ts, o, h, l, c)
        self.prev_close: float | None = None
        self.prev_zone = _FIRST                 # gap between levels of the last real close today
        self.trades_today = 0
        self.pending: dict[str, dict] = {}      # entry order id -> its signal, waiting for the fill
        self.legs: dict[int, dict] = {}         # leg id -> the open trade's exit plan
        self._leg_ids = 0
        self.signals: list[dict] = []           # every signal and what happened to it
        self.prev_bars: list[tuple] | None = None  # yesterday's 1m bars (value-area profile)
        self.va: ValueArea | None = None

    # ---------- helpers ----------
    def _log(self, sig: dict, status: str, **extra) -> None:
        s = {**sig, "status": status, **extra}
        self.signals.append(s)
        self.b._emit("strategy", {"strategy": "opening_lines", "symbol": self.symbol, **s})

    def _pos(self) -> int:
        return self.b.net_qty(self.symbol)

    def _key(self, leg: int) -> tuple:
        return (self.symbol, self.r.product, leg)

    def _sync_legs(self) -> None:
        """Forget trades the broker has closed (target, stop, square-off)."""
        for leg in [k for k in self.legs if self._key(k) not in self.b.open_trades]:
            del self.legs[leg]

    def _open_legs(self) -> list[dict]:
        self._sync_legs()
        return [a for a in self.legs.values() if not a["done"]]

    def _cancel_exits(self, reason: str, leg: int | None = None) -> None:
        for o in self.b.orders.values():
            if o.symbol == self.symbol and o.tag in (TAG_TARGET, TAG_STOP) and o.order_type != "MARKET" \
                    and o.status in ("OPEN", "TRIGGER PENDING") and (leg is None or o.meta.get("leg") == leg):
                self.b.cancel_order(o.id, reason)

    def _flatten(self, ts, price, reason: str) -> None:
        self.b.square_off(self.symbol, ts, price, reason=reason, products=(self.r.product,))
        self.legs.clear()

    def _new_day(self, d) -> None:
        if self.minute_bars:
            self.prev_bars = self.minute_bars
        self.va = None
        self.day, self.setup, self.minute_bars = d, None, []
        self.trades_today, self.pending, self.legs = 0, {}, {}
        self.prev_zone = _FIRST

    def _track_zone(self, close: float, close_min: int) -> None:
        s = self.setup
        if s and s["start"] is not None and close_min > OPEN_MIN + 2:
            z = zone(close, s["start"], self.r.step, self.r.band)
            if z is not None:
                self.prev_zone = z

    # ---------- warm-up (bars already played before auto-trading was switched on) ----------
    def warm(self, df) -> None:
        for row in df.itertuples(index=False):
            ts = row.ts
            if self.day != ts.date():
                self._new_day(ts.date())
            self.minute_bars.append((ts, row.open, row.high, row.low, row.close))
            self._maybe_setup()
            close_min = ts.hour * 60 + ts.minute + 1
            if (close_min - OPEN_MIN) % self.r.timeframe == 0:
                self.prev_close = row.close
                self._track_zone(row.close, close_min)
            if self.r.entry_va and (close_min - OPEN_MIN) % self.r.va_timeframe == 0:
                self._va_signal(close_min)            # keep the value-area state (no orders while warming)

    def _maybe_setup(self) -> None:
        if self.setup is None and len(self.minute_bars) >= 2:
            df = pd.DataFrame(self.minute_bars[:2], columns=["ts", "open", "high", "low", "close"])
            self.setup = day_setup(df)

    # ---------- main hook ----------
    def on_bar(self, ts: pd.Timestamp, bar: tuple, fills=()) -> None:
        o, h, l, c = bar[:4]
        if self.day != ts.date():
            self._new_day(ts.date())
        self._on_fills(ts, bar, fills)
        self.minute_bars.append((ts, o, h, l, c))
        self._maybe_setup()
        close_min = ts.hour * 60 + ts.minute + 1
        b = self.b
        b.now = ts + pd.Timedelta(minutes=1)
        # time exits
        if (self._pos() or self.legs) and close_min >= _hm(self.r.squareoff) and self.r.product == "MIS":
            self._flatten(b.now, c, "auto square-off 15:20")
            return
        if (self._pos() or self.legs) and self.flat_at_session_end and self.sessions:
            from .sessions import session_index
            si = session_index(self.sessions, close_min - 1)
            if si is not None and close_min >= self.sessions[si].end:
                self._flatten(b.now, c, "session end")
        self._next_close(ts, close_min, c)
        # evaluate on the close of each `timeframe` candle
        if (close_min - OPEN_MIN) % self.r.timeframe == 0:
            to, th, tl, tc = self._chunk(self.r.timeframe)
            prev = self.prev_close
            self.prev_close = tc
            self._manage(tc)
            self._evaluate(ts, (to, th, tl, tc), prev, close_min)
            self._track_zone(tc, close_min)
        # value-area rules on their own candle size
        if self.r.entry_va and (close_min - OPEN_MIN) % self.r.va_timeframe == 0:
            sig = self._va_signal(close_min)
            if sig and not ((sig["side"] == "BUY" and self.r.direction == "short") or (sig["side"] == "SELL" and self.r.direction == "long")):
                self._enter(ts, sig, self._chunk(self.r.va_timeframe), close_min, self.r.va_timeframe)

    def _chunk(self, n: int) -> tuple:
        chunk = self.minute_bars[-n:]
        return chunk[0][1], max(x[2] for x in chunk), min(x[3] for x in chunk), chunk[-1][4]

    def _va_signal(self, close_min: int) -> dict | None:
        """Feed the closed value-area candle to V1-V4."""
        r = self.r
        n = r.va_timeframe
        if len(self.minute_bars) < n:
            return None
        if r.va_profile == "developing":
            if close_min < OPEN_MIN + 60:                       # the first hour builds the profile
                return None
            va = profile(self.minute_bars[:-n], r.va_bucket, r.va_pct)
        elif self.va is None:
            va = profile(self.prev_bars, r.va_bucket, r.va_pct) if self.prev_bars else None
        else:
            va = None
        if self.va is None:
            if va is None:
                return None
            self.va = ValueArea(va, r)
        elif va is not None:
            self.va.update(va)
        start = self.setup["start"] if self.setup else None
        return self.va.on_candle(*self._chunk(n), start)

    # ---------- exits that are decided on a candle's close ----------
    def _exit_market(self, a: dict, tag: str, reason: str) -> None:
        self._cancel_exits(reason, a["leg"])
        t = self.b.open_trades.get(self._key(a["leg"]))
        if t:
            self.b.place_order(self.symbol, "SELL" if a["long"] else "BUY", t.qty - t._exit_qty, "MARKET",
                               self.r.product, tag=tag, meta={"leg": a["leg"]})
        a["done"] = True

    def _next_close(self, ts, close_min: int, c: float) -> None:
        """Next-candle exit: the first full candle after the entry must not close worse than the signal close."""
        for a in self._open_legs():
            if a["next_checked"] or a.get("signal_close") is None:
                continue
            tf = a["tf"]
            if (close_min - OPEN_MIN) % tf or ts + pd.Timedelta(minutes=1) <= a["since"]:
                continue
            a["next_checked"] = True
            d = 1 if a["long"] else -1
            if (c - a["signal_close"]) * d < 0:
                self._exit_market(a, TAG_NEXT, "next candle closed against the signal close")

    def _manage(self, close: float) -> None:
        r = self.r
        for a in self._open_legs():
            a["candles"] += 1
            d = 1 if a["long"] else -1
            if a["target"] is not None and r.target_fill == "close" and (close - a["target"]) * d >= 0:
                self._exit_market(a, TAG_TARGET, "target closed")
                continue
            if r.stop_on == "close" and a["checked"] and (close - a["stop"]) * d <= 0:
                self._exit_market(a, TAG_STOP, "closed past the stop")
                continue
            if not a["checked"] and a["candles"] >= r.wait_candles:
                a["checked"] = True
                bad = (close - a["stop"]) * d <= 0 if r.check == "past_stop" else (close - a["entry"]) * d <= 0
                if bad:
                    self._exit_market(a, TAG_CHECK, f"{r.wait_candles}-candle check")
                    continue
                # the trade passed the check: the points stop now rests in the market
                self._cancel_exits("stop moves after the check", a["leg"])
                self._rest_exits(a["leg"], a["stop"] if r.stop_on == "touch" else None,
                                 a["target"] if r.target_fill == "touch" else None, a["qty"], a["long"])

    def _evaluate(self, ts, bar, prev, close_min) -> None:
        r = self.r
        s = self.setup
        if not s or s["start"] is None:                                   # 1. setup gate
            return
        if close_min <= OPEN_MIN + 2:                                     # opening candles set the line
            return
        sig = entry_signal(*bar, prev, s["start"], r, self.prev_zone)
        if not sig:
            return
        self._enter(ts, {**sig, "rule": "E1"}, bar, close_min, r.timeframe)

    def _enter(self, ts, sig, bar, close_min, tf) -> None:
        """Gates 2-7 and the entry order, for a signal from any entry rule."""
        r, b = self.r, self.b
        sig = {**sig, "time": (ts + pd.Timedelta(minutes=1) - pd.Timedelta(minutes=tf)).isoformat(),
               "closed_at": (ts + pd.Timedelta(minutes=1)).isoformat()}
        if not (_hm(r.entry_from) <= close_min <= _hm(r.entry_until)):   # 2. time gate
            return self._log(sig, "skipped", reason="outside entry hours")
        if self.sessions:                                                 # 3. session gate
            from .sessions import session_index
            if session_index(self.sessions, close_min) is None:
                return self._log(sig, "skipped", reason="outside session")
        want = 1 if sig["side"] == "BUY" else -1
        if self.pending:
            return self._log(sig, "skipped", reason="entry order pending")
        open_ = self._open_legs()
        if open_ or self._pos():                                          # 4. position gate
            opposite = any(a["long"] != (want > 0) for a in open_)
            # options: a long is a CE and a short a PE; both at once can't share one netted position here
            can_add = r.parallel and open_ and not (opposite and b.ins(self.symbol).contract == "OPT")
            if can_add and r.max_open and len(open_) >= r.max_open:
                return self._log(sig, "skipped", reason=f"{len(open_)} trades already open (max {r.max_open})")
            if not can_add:
                same = not open_ or not opposite
                if same or r.on_opposite == "ignore":
                    return self._log(sig, "skipped", reason="already in a trade")
                self._cancel_exits("opposite signal")
                self._flatten(b.now, bar[3], "opposite signal")
                if r.on_opposite == "exit":
                    return self._log(sig, "exit only", reason="closed the open trade")
        if r.max_trades and self.trades_today >= r.max_trades:            # 5. day limit (0 = no limit)
            return self._log(sig, "skipped", reason=f"max {r.max_trades} trades a day")
        c = bar[3]
        if r.no_room:                                                     # 6. no room
            t = sig["target"]
            if t is not None and ((want > 0 and c >= t) or (want < 0 and c <= t)):
                return self._log(sig, "skipped", reason="close already past the target")
            if (want > 0 and c < sig["stop"]) or (want < 0 and c > sig["stop"]):
                return self._log(sig, "skipped", reason="close already past the stop")
        t = sig.get("target")                                             # 7. near target (user, 2026-12-05)
        if r.near_target and sig.get("rule", "E1") == "E1" and t is not None and (t - c) * want < r.band:
            return self._log(sig, "skipped", reason=f"inside the next level's ±{r.band:g} zone ({abs(t - c):.1f} pts to target)")
        ins = b.ins(self.symbol)
        per_lot = ins.unit_margin(c, r.product) * self.lot      # options: premium × lot qty
        # keep ~2% free for slippage and charges, as Kite blocks a little extra on market orders
        afford = int(max(b.available(), 0) * 0.98 // per_lot) if per_lot else 0
        lots = afford if r.size == "max" else max(1, r.lots)
        if afford < 1 or (r.size == "fixed" and lots > afford):
            need = per_lot * max(1, lots)
            return self._log(sig, "skipped", reason=f"not enough capital: {lots} {'lot' if self.lot > 1 else 'unit'}{'s' if lots != 1 else ''} needs ₹{need:,.0f} margin, ₹{max(b.available(), 0):,.0f} free")
        qty = lots * self.lot
        self._leg_ids += 1
        leg = self._leg_ids
        o = b.place_order(self.symbol, sig["side"], qty, "MARKET", r.product, tag=TAG_ENTRY, meta={"leg": leg, "trade_meta": {
            "strategy": "opening_lines", "rule": sig["rule"], "level": sig["level"], "target": sig["target"],
            "stop": sig["stop"], "take": sig.get("take"), "signal_ts": sig["closed_at"], "signal_close": round(c, 2)}})
        if o.status == "REJECTED":
            return self._log(sig, "rejected", reason=o.reason)
        self.trades_today += 1
        self.pending[o.id] = {"order": o.id, "leg": leg, **sig, "tf": tf}
        self._log(sig, "entered", order_id=o.id, parallel=len(open_) if open_ else 0)
        if r.fill == "signal_close":
            f = b._fill(o, round_tick(c), b.now)
            self._place_exits(f)

    # ---------- fills ----------
    def _on_fills(self, ts, bar, fills) -> None:
        for f in fills:
            if f.symbol == self.symbol and f.tag == TAG_ENTRY and f.order_id in self.pending:
                self._place_exits(f)
                # exits rest from the moment of the fill: check the rest of this same candle too
                self.b.process_bar(self.symbol, ts, *bar[:4])
        self._sync_legs()

    def _rest_exits(self, leg: int, stop: float | None, target: float | None, qty: int, long_: bool) -> None:
        """Resting exit orders for one trade, linked one-cancels-other: SL-M (or SL) stop and LIMIT target."""
        r, b = self.r, self.b
        side = "SELL" if long_ else "BUY"
        oco = b.new_oco()
        ltp = b.ltp.get(self.symbol)
        meta = {"leg": leg}
        if stop is not None:
            if ltp is not None and ((long_ and ltp <= stop) or (not long_ and ltp >= stop)):   # already through it
                b.close_leg(self.symbol, r.product, leg, b.now, ltp, reason=TAG_STOP)
                return
            if r.stop_order == "SL":
                px = stop - r.sl_buffer if long_ else stop + r.sl_buffer
                so = b.place_order(self.symbol, side, qty, "SL", r.product, price=px, trigger=stop, tag=TAG_STOP, oco=oco, meta=meta)
            else:
                so = b.place_order(self.symbol, side, qty, "SL-M", r.product, trigger=stop, tag=TAG_STOP, oco=oco, meta=meta)
            if so.status == "REJECTED":
                b.close_leg(self.symbol, r.product, leg, b.now, ltp, reason=TAG_STOP)
                return
        if target is not None:
            b.place_order(self.symbol, side, qty, "LIMIT", r.product, price=target, tag=TAG_TARGET, oco=oco, meta=meta)

    def _place_exits(self, f) -> None:
        p, r, b = self.pending.pop(f.order_id, None), self.r, self.b
        if not p:
            return
        long_ = f.side == "BUY"
        d = 1 if long_ else -1
        b.ltp[self.symbol] = f.price
        e1 = p.get("rule", "E1") == "E1"                               # value-area trades keep their wick stop
        stop = round_tick(f.price - d * r.stop_pts) if (e1 and r.stop == "points") else p["stop"]   # points: from the fill
        if e1 and r.stop == "signal_candle" and p.get("candle_stop") is not None:
            stop = p["candle_stop"]                                     # the trigger candle's low / high ...
            if r.stop_max and (f.price - stop) * d > r.stop_max:
                stop = round_tick(f.price - d * r.stop_max)             # ... but never more than stop_max from the fill
        if e1 and r.stop == "signal_close":
            stop = round_tick(p["close"] - d * r.stop_offset)
        take = None if p["target"] is None else round_tick(p["target"] - d * r.target_gap)
        waiting = e1 and r.stop == "points" and r.wait_candles > 0
        leg = p["leg"]
        ot = b.open_trades.get(self._key(leg))
        if ot:
            ot.meta["stop"] = stop                                      # the real stop, from the fill
            ot.meta["take"] = take
            ot.meta["hard_stop"] = p.get("hard_stop") if waiting else None
        self.legs[leg] = {"leg": leg, "long": long_, "entry": f.price, "qty": f.qty, "stop": stop, "target": take,
                          "candles": 0, "checked": not waiting, "done": False,
                          "signal_close": p.get("close"), "tf": p.get("tf", r.timeframe), "since": f.ts,
                          "next_checked": not r.next_close_exit}
        first_stop = p.get("hard_stop") if waiting else stop          # while waiting only the safety stop rests
        if r.stop_on == "close" and not waiting:
            first_stop = None                                           # the stop is checked on each close instead
        self._rest_exits(leg, first_stop, take if r.target_fill == "touch" else None, f.qty, long_)


def trades_view(b, symbol: str, last_close: float | None, day=None) -> list[dict]:
    """The strategy's trades in a broker (closed ones, plus the open one as "running")."""
    out = []
    for t in b.trades:
        if t.symbol != symbol or t.entry_tag != TAG_ENTRY or (day and t.entry_ts.date() != day):
            continue
        x = t.as_dict()
        x["points"] = round((x["exit_price"] - x["entry_price"]) * (1 if x["direction"] == "LONG" else -1), 2)
        out.append(x)
    for t in b.open_trades.values():
        if t.symbol == symbol and t.entry_tag == TAG_ENTRY and last_close is not None:
            x = t.as_dict()
            d = 1 if x["direction"] == "LONG" else -1
            x.update({"exit_ts": None, "exit_price": round(last_close, 2), "exit_reason": "open",
                      "points": round((last_close - x["entry_price"]) * d, 2),
                      "gross": round((last_close - x["entry_price"]) * d * x["qty"] * b.ins(symbol).point_value, 2)})
            if x.get("premium_in") is not None:
                x["premium_out"] = round_tick(b.ins(symbol).option_premium(x["entry_price"], last_close, d > 0))
            x["net"] = round(x["gross"] - x["charges"], 2)
            out.append(x)
    return out


def simulate(df: pd.DataFrame, symbol: str, rules: Rules, capital: float = 1e9, contract: str = "FUT",
             live: bool = False) -> dict:
    """Run the rules over 1-minute bars with a fresh simulated broker (chart preview)."""
    from .broker.sim import SimBroker
    b = SimBroker(capital, contract=contract)
    t = Trader(b, symbol, rules)
    for row in df.itertuples(index=False):
        bar = (row.open, row.high, row.low, row.close)
        b.now = row.ts
        fills = b.process_bar(symbol, row.ts, *bar)
        t.on_bar(row.ts, bar, fills)
    if b.has_open(symbol) and not df.empty:
        b.square_off(symbol, b.now, float(df["close"].iloc[-1]), reason="open")  # still running: mark at last close
    trades = [x.as_dict() for x in b.trades]
    for x in trades:
        d = 1 if x["direction"] == "LONG" else -1
        x["points"] = round((x["exit_price"] - x["entry_price"]) * d, 2)
    signals = grade(t.signals, df, rules, live=live)
    return {"signals": signals, "trades": trades, "predictions": prediction_stats(signals)}


# ======================================================================================
# Was the prediction right?
# ======================================================================================
# Every signal predicts "price goes to the target before the stop". We check that from the signal
# candle's close, minute by minute, for the rest of the day, whether or not a trade was taken:
#   right    the target was reached first
#   wrong    the stop was reached first (or both inside one candle: we assume the stop, as for trades), or
#            with next_close_exit the first candle after the signal closed worse than the signal close
#   open     neither by the square-off time; points = where price stood then
#   pending  the day isn't over yet (live replay)
# Also: best move in our favour (MFE), worst move against us (MAE) and minutes to the result.

def grade(signals: list[dict], df: pd.DataFrame, rules: Rules, live: bool = False) -> list[dict]:
    if df.empty or not signals:
        return signals
    sq = _hm(rules.squareoff)
    days = {d: g for d, g in df.groupby(df["ts"].dt.date)}
    last_ts = df["ts"].iloc[-1]
    for s in signals:
        t0 = pd.Timestamp(s["closed_at"])
        g = days.get(t0.date())
        if g is None:
            continue
        g = g[(g["ts"] >= t0) & (g["ts"].dt.hour * 60 + g["ts"].dt.minute < sq)]
        long_ = s["side"] == "BUY"
        d = 1 if long_ else -1
        ref, stop = s["close"], s["stop"]
        tgt = s.get("take", s.get("target"))         # the take-profit price: target_gap before the level
        waiting = rules.stop == "points" and rules.wait_candles > 0 and s.get("rule", "E1") == "E1"
        live_stop = s.get("hard_stop") if waiting else stop       # what can stop us out right now
        candles, checked = 0, not waiting
        next_tf = rules.va_timeframe if str(s.get("rule", "E1")).startswith("V") else rules.timeframe
        next_done = not rules.next_close_exit
        mfe = mae = 0.0
        outcome, at, pts = None, None, 0.0
        for row in g.itertuples(index=False):
            fav = (row.high - ref) if long_ else (ref - row.low)
            adv = (ref - row.low) if long_ else (row.high - ref)
            mfe, mae = max(mfe, fav), max(mae, adv)
            by_close = rules.stop_on == "close" and checked
            hit_stop = live_stop is not None and not by_close and (row.low <= live_stop if long_ else row.high >= live_stop)
            hit_tgt = tgt is not None and rules.target_fill == "touch" and (row.high >= tgt if long_ else row.low <= tgt)
            if hit_stop:
                outcome, at, pts = "wrong", row.ts, (live_stop - ref) * d
                break
            if hit_tgt:
                outcome, at, pts = "right", row.ts, abs(tgt - ref)
                break
            if not next_done and (row.ts.hour * 60 + row.ts.minute + 1 - OPEN_MIN) % next_tf == 0:
                next_done = True                 # next-candle exit: the first candle after the signal
                if (row.close - ref) * d < 0:
                    outcome, at, pts = "wrong", row.ts, (row.close - ref) * d
                    break
            if (row.ts.hour * 60 + row.ts.minute + 1 - OPEN_MIN) % rules.timeframe == 0:   # a candle closed
                candles += 1
                if tgt is not None and rules.target_fill == "close" and (row.close - tgt) * d >= 0:
                    outcome, at, pts = "right", row.ts, (row.close - ref) * d
                    break
                if by_close and (row.close - stop) * d <= 0:
                    outcome, at, pts = "wrong", row.ts, (row.close - ref) * d
                    break
                if not checked and candles >= rules.wait_candles:
                    checked = True
                    bad = (row.close - stop) * d <= 0 if rules.check == "past_stop" else (row.close - ref) * d <= 0
                    if bad:
                        outcome, at, pts = "wrong", row.ts, (row.close - ref) * d
                        break
                    live_stop = stop
        if outcome is None:
            day_over = not (live and t0.date() == last_ts.date() and last_ts.hour * 60 + last_ts.minute < sq - 1)
            if day_over:
                outcome = "open"
                if g.empty:                      # signal at the very end of the day: nothing left to test
                    at, pts = t0, 0.0
                else:
                    end = g.iloc[-1]
                    at = end["ts"]
                    pts = (end["close"] - ref) if long_ else (ref - end["close"])
            else:
                outcome = "pending"
                if not g.empty:
                    pts = (g.iloc[-1]["close"] - ref) if long_ else (ref - g.iloc[-1]["close"])
        s.update({"outcome": outcome, "resolved_at": at.isoformat() if at is not None else None,
                  "outcome_points": round(float(pts), 2), "mfe": round(float(mfe), 2), "mae": round(float(mae), 2),
                  "minutes": int((at - t0).total_seconds() // 60) + 1 if at is not None else None})
    return signals


def prediction_stats(signals: list[dict]) -> dict:
    def block(xs):
        n = {k: sum(1 for x in xs if x.get("outcome") == k) for k in ("right", "wrong", "open", "pending")}
        decided = n["right"] + n["wrong"]
        return {**n, "total": len(xs), "accuracy": round(n["right"] / decided * 100, 1) if decided else None,
                "points": round(sum(x.get("outcome_points", 0) for x in xs if x.get("outcome") != "pending"), 2),
                "avg_mfe": round(sum(x.get("mfe", 0) for x in xs) / len(xs), 2) if xs else None,
                "avg_mae": round(sum(x.get("mae", 0) for x in xs) / len(xs), 2) if xs else None}
    return {"all": block(signals), "entered": block([s for s in signals if s["status"] == "entered"]),
            "skipped": block([s for s in signals if s["status"] != "entered"])}
