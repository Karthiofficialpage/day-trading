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
#   4. Position gate  one position at a time. A new signal while in a trade follows `on_opposite`:
#                     ignore it, exit, or exit and reverse. A same-direction signal is always ignored.
#   5. Day limit      at most `max_trades` entries per day (0, the default, = no limit).
#   6. No room        skip when the close is already at or past the target (or the stop).
# Exits are resting orders, like an algo on Kite Connect places them right after the entry fills:
#   target  LIMIT at the next level in the trade's direction
#   stop    SL-M (or SL with a buffer) at the level on the other side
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
    cross: str = "open"            # open: candle opened on the other side | prev_close | wick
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
    stop: str = "opposite_level"   # opposite_level | level_band | points (stop_pts from the entry price)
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
    on_opposite: str = "ignore"    # ignore | exit | reverse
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


def entry_signal(o: float, h: float, l: float, c: float, prev_close: float | None, start: float, r: Rules) -> dict | None:
    """E1 on one closed candle. Returns side, crossed level, target and stop, or None."""
    if not r.entry_e1 or c == o:
        return None
    up = c > o
    if (up and r.direction == "short") or (not up and r.direction == "long"):
        return None
    ref = {"open": o, "prev_close": prev_close if prev_close is not None else o, "wick": l if up else h}[r.cross]
    lo, hi = min(ref, c, l), max(ref, c, h)
    k0, k1 = int((lo - start) // r.step) - 1, int((hi - start) // r.step) + 2
    best = None
    for k in range(k0, k1):
        L = start + k * r.step
        if up and c >= L + r.band and ref < L:
            best = L if best is None or L > best else best
        if not up and c <= L - r.band and ref > L:
            best = L if best is None or L < best else best
    if best is None:
        return None
    L = best
    d = 1 if up else -1
    target = L + d * r.step if r.target == "next_level" else None
    opposite = L - d * r.step
    if r.stop == "points":
        stop = c - d * r.stop_pts            # from the entry (the signal close here; the fill price for trades)
    elif r.stop == "level_band":
        stop = L - d * r.band
    else:
        stop = opposite
    hard = opposite if (r.stop == "points" and r.wait_candles > 0 and r.hard_stop == "opposite_level") else None
    return {"side": "BUY" if up else "SELL", "level": round(L, 2), "target": None if target is None else round(target, 2),
            "stop": round(stop, 2), "hard_stop": None if hard is None else round(hard, 2), "close": c,
            "k": int(round((L - start) / r.step))}


class Trader:
    """Runs the rule stack for one symbol on top of a SimBroker, the way an algo uses the Kite API:
    place_order(MARKET) after a signal candle closes, then a LIMIT target and an SL-M stop linked OCO.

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
        self.trades_today = 0
        self.pending: dict | None = None        # entry placed, waiting for its fill
        self.active: dict | None = None         # the open trade's exit plan (wait-and-assess, close-based target)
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

    def _cancel_exits(self, reason: str) -> None:
        for o in self.b.orders.values():
            if o.symbol == self.symbol and o.tag in (TAG_TARGET, TAG_STOP) and o.order_type != "MARKET" \
                    and o.status in ("OPEN", "TRIGGER PENDING"):
                self.b.cancel_order(o.id, reason)

    def _new_day(self, d) -> None:
        if self.minute_bars:
            self.prev_bars = self.minute_bars
        self.va = None
        self.day, self.setup, self.minute_bars = d, None, []
        self.trades_today, self.pending, self.active = 0, None, None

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
        if self._pos() and close_min >= _hm(self.r.squareoff) and self.r.product == "MIS":
            b.square_off(self.symbol, b.now, c, reason="auto square-off 15:20")
            return
        if self._pos() and self.flat_at_session_end and self.sessions:
            from .sessions import session_index
            si = session_index(self.sessions, close_min - 1)
            if si is not None and close_min >= self.sessions[si].end:
                b.square_off(self.symbol, b.now, c, reason="session end", products=(self.r.product,))
        self._next_close(ts, close_min, c)
        # evaluate on the close of each `timeframe` candle
        if (close_min - OPEN_MIN) % self.r.timeframe == 0:
            to, th, tl, tc = self._chunk(self.r.timeframe)
            prev = self.prev_close
            self.prev_close = tc
            self._manage(tc)
            self._evaluate(ts, (to, th, tl, tc), prev, close_min)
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
    def _exit_market(self, tag: str, reason: str) -> None:
        a = self.active
        self._cancel_exits(reason)
        pos = self._pos()
        if pos:
            self.b.place_order(self.symbol, "SELL" if pos > 0 else "BUY", abs(pos), "MARKET", self.r.product, tag=tag)
        if a:
            a["done"] = True

    def _next_close(self, ts, close_min: int, c: float) -> None:
        """Next-candle exit: the first full candle after the entry must not close worse than the signal close."""
        a = self.active
        if not a or a.get("done") or a["next_checked"] or a.get("signal_close") is None:
            return
        if not self._pos():
            return
        tf = a["tf"]
        if (close_min - OPEN_MIN) % tf or ts + pd.Timedelta(minutes=1) <= a["since"]:
            return
        a["next_checked"] = True
        d = 1 if a["long"] else -1
        if (c - a["signal_close"]) * d < 0:
            self._exit_market(TAG_NEXT, "next candle closed against the signal close")

    def _manage(self, close: float) -> None:
        a, r = self.active, self.r
        if not a or a.get("done"):
            return
        if not self._pos():
            self.active = None
            return
        a["candles"] += 1
        d = 1 if a["long"] else -1
        if a["target"] is not None and r.target_fill == "close" and (close - a["target"]) * d >= 0:
            return self._exit_market(TAG_TARGET, "target closed")
        if not a["checked"] and a["candles"] >= r.wait_candles:
            a["checked"] = True
            bad = (close - a["stop"]) * d <= 0 if r.check == "past_stop" else (close - a["entry"]) * d <= 0
            if bad:
                return self._exit_market(TAG_CHECK, f"{r.wait_candles}-candle check")
            # the trade passed the check: the points stop now rests in the market
            self._cancel_exits("stop moves after the check")
            self._rest_exits(a["stop"], a["target"] if r.target_fill == "touch" else None, a["qty"], a["long"])

    def _evaluate(self, ts, bar, prev, close_min) -> None:
        r, b = self.r, self.b
        s = self.setup
        if not s or s["start"] is None:                                   # 1. setup gate
            return
        if close_min <= OPEN_MIN + 2:                                     # opening candles set the line
            return
        sig = entry_signal(*bar, prev, s["start"], r)
        if not sig:
            return
        self._enter(ts, {**sig, "rule": "E1"}, bar, close_min, r.timeframe)

    def _enter(self, ts, sig, bar, close_min, tf) -> None:
        """Gates 2-6 and the entry order, for a signal from any entry rule."""
        r, b = self.r, self.b
        sig = {**sig, "time": (ts + pd.Timedelta(minutes=1) - pd.Timedelta(minutes=tf)).isoformat(),
               "closed_at": (ts + pd.Timedelta(minutes=1)).isoformat()}
        if not (_hm(r.entry_from) <= close_min <= _hm(r.entry_until)):   # 2. time gate
            return self._log(sig, "skipped", reason="outside entry hours")
        if self.sessions:                                                 # 3. session gate
            from .sessions import session_index
            if session_index(self.sessions, close_min) is None:
                return self._log(sig, "skipped", reason="outside session")
        pos = self._pos()
        want = 1 if sig["side"] == "BUY" else -1
        if self.pending:
            return self._log(sig, "skipped", reason="entry order pending")
        if pos:                                                           # 4. position gate
            if (pos > 0) == (want > 0) or r.on_opposite == "ignore":
                return self._log(sig, "skipped", reason="already in a trade")
            self._cancel_exits("opposite signal")
            b.square_off(self.symbol, b.now, bar[3], reason="opposite signal", products=(r.product,))
            if r.on_opposite == "exit":
                return self._log(sig, "exit only", reason="closed the open trade")
        if r.max_trades and self.trades_today >= r.max_trades:            # 5. day limit (0 = no limit)
            return self._log(sig, "skipped", reason=f"max {r.max_trades} trades a day")
        c = bar[3]
        if r.no_room:                                                     # 6. no room
            t = sig["target"]
            if t is not None and ((want > 0 and c >= t) or (want < 0 and c <= t)):
                return self._log(sig, "skipped", reason="close already past the target")
            if (want > 0 and c <= sig["stop"]) or (want < 0 and c >= sig["stop"]):
                return self._log(sig, "skipped", reason="close already past the stop")
        ins = b.ins(self.symbol)
        per_lot = ins.unit_margin(c, r.product) * self.lot      # options: premium × lot qty
        # keep ~2% free for slippage and charges, as Kite blocks a little extra on market orders
        afford = int(max(b.available(), 0) * 0.98 // per_lot) if per_lot else 0
        lots = afford if r.size == "max" else max(1, r.lots)
        if afford < 1 or (r.size == "fixed" and lots > afford):
            need = per_lot * max(1, lots)
            return self._log(sig, "skipped", reason=f"not enough capital: {lots} {'lot' if self.lot > 1 else 'unit'}{'s' if lots != 1 else ''} needs ₹{need:,.0f} margin, ₹{max(b.available(), 0):,.0f} free")
        qty = lots * self.lot
        o = b.place_order(self.symbol, sig["side"], qty, "MARKET", r.product, tag=TAG_ENTRY, meta={"trade_meta": {
            "strategy": "opening_lines", "rule": sig["rule"], "level": sig["level"], "target": sig["target"],
            "stop": sig["stop"], "signal_ts": sig["closed_at"], "signal_close": round(c, 2)}})
        if o.status == "REJECTED":
            return self._log(sig, "rejected", reason=o.reason)
        self.trades_today += 1
        self.pending = {"order": o.id, **sig, "tf": tf}
        self._log(sig, "entered", order_id=o.id)
        if r.fill == "signal_close":
            f = b._fill(o, round_tick(c), b.now)
            self._place_exits(f)

    # ---------- fills ----------
    def _on_fills(self, ts, bar, fills) -> None:
        for f in fills:
            if f.symbol == self.symbol and f.tag == TAG_ENTRY and self.pending and self.pending["order"] == f.order_id:
                self._place_exits(f)
                # exits rest from the moment of the fill: check the rest of this same candle too
                self.b.process_bar(self.symbol, ts, *bar[:4])

    def _rest_exits(self, stop: float | None, target: float | None, qty: int, long_: bool) -> None:
        """Resting exit orders, linked one-cancels-other: SL-M (or SL) stop and LIMIT target."""
        r, b = self.r, self.b
        side = "SELL" if long_ else "BUY"
        oco = b.new_oco()
        ltp = b.ltp.get(self.symbol)
        if stop is not None:
            if ltp is not None and ((long_ and ltp <= stop) or (not long_ and ltp >= stop)):   # already through it
                b.square_off(self.symbol, b.now, ltp, reason=TAG_STOP, products=(r.product,))
                return
            if r.stop_order == "SL":
                px = stop - r.sl_buffer if long_ else stop + r.sl_buffer
                so = b.place_order(self.symbol, side, qty, "SL", r.product, price=px, trigger=stop, tag=TAG_STOP, oco=oco)
            else:
                so = b.place_order(self.symbol, side, qty, "SL-M", r.product, trigger=stop, tag=TAG_STOP, oco=oco)
            if so.status == "REJECTED":
                b.square_off(self.symbol, b.now, ltp, reason=TAG_STOP, products=(r.product,))
                return
        if target is not None:
            b.place_order(self.symbol, side, qty, "LIMIT", r.product, price=target, tag=TAG_TARGET, oco=oco)

    def _place_exits(self, f) -> None:
        p, r, b = self.pending, self.r, self.b
        self.pending = None
        if not p:
            return
        long_ = f.side == "BUY"
        d = 1 if long_ else -1
        b.ltp[self.symbol] = f.price
        e1 = p.get("rule", "E1") == "E1"                               # value-area trades keep their wick stop
        stop = round_tick(f.price - d * r.stop_pts) if (e1 and r.stop == "points") else p["stop"]   # points: from the fill
        waiting = e1 and r.stop == "points" and r.wait_candles > 0
        ot = b.open_trades.get((self.symbol, r.product))
        if ot:
            ot.meta["stop"] = stop                                      # the real stop, from the fill
            ot.meta["hard_stop"] = p.get("hard_stop") if waiting else None
        self.active = {"long": long_, "entry": f.price, "qty": f.qty, "stop": stop, "target": p["target"],
                       "candles": 0, "checked": not waiting, "done": False,
                       "signal_close": p.get("close"), "tf": p.get("tf", r.timeframe), "since": f.ts,
                       "next_checked": not r.next_close_exit}
        first_stop = p.get("hard_stop") if waiting else stop          # while waiting only the safety stop rests
        self._rest_exits(first_stop, p["target"] if r.target_fill == "touch" else None, f.qty, long_)


def trades_view(b, symbol: str, last_close: float | None, day=None) -> list[dict]:
    """The strategy's trades in a broker (closed ones, plus the open one as "running")."""
    out = []
    for t in b.trades:
        if t.symbol != symbol or t.entry_tag != TAG_ENTRY or (day and t.entry_ts.date() != day):
            continue
        x = t.as_dict()
        x["points"] = round((x["exit_price"] - x["entry_price"]) * (1 if x["direction"] == "LONG" else -1), 2)
        out.append(x)
    for (sym, _), t in b.open_trades.items():
        if sym == symbol and t.entry_tag == TAG_ENTRY and last_close is not None:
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
    if b.net_qty(symbol) and not df.empty:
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
        ref, tgt, stop = s["close"], s.get("target"), s["stop"]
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
            hit_stop = live_stop is not None and (row.low <= live_stop if long_ else row.high >= live_stop)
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
