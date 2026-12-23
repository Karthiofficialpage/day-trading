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


def day_setup(day: pd.DataFrame, bar: int = 1) -> dict | None:
    """Setup for one day of bars. None until both opening candles exist.
    bar=5 (days we only have TradingView 5-minute bars for): the opening candles are 09:15 and 09:20."""
    mins = day["ts"].dt.hour * 60 + day["ts"].dt.minute
    c1 = day[mins == FIRST]
    c2 = day[mins == OPEN_MIN + bar]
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
        "bar": bar,        # opening candle size in minutes
    }


def setups(df: pd.DataFrame, bar: int = 1) -> list[dict]:
    """Setup for every day in a frame of bars (ts, open, high, low, close), `bar` minutes each."""
    if df.empty:
        return []
    out = []
    for _, day in df.groupby(df["ts"].dt.date, sort=True):
        s = day_setup(day, bar)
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
#   3b. OB filter     (ob_filter, off by default) a live order block on the trade's side, reached just before the signal.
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
#   trailing (trail, off by default) after each candle the stop follows the best price since the entry.
#   next close (user's rule, 2026-12-05) the first candle after the entry, on the trade's own candle size
#                   (5m for a 5-minute trade), must not close worse than the signal candle's close: a long
#                   exits if it closes lower, a short if it closes higher. MARKET exit at the next open.
#
# Fills (how Kite would execute it):
#   A candle's close is only known once the candle has finished, so the order goes in after the close
#   as a MARKET order and fills at the next candle's open (plus slippage) - "next_open", the default.
#   "signal_close" fills at the signal candle's close: an ideal, slightly optimistic reference.

from dataclasses import asdict, dataclass, fields, replace  # noqa: E402

from .instruments import round_tick  # noqa: E402
from .extra_rules import LevelBreak, Scalp  # noqa: E402
from .sr_zones import ZoneTracker  # noqa: E402
from .value_area import ValueArea, profile  # noqa: E402
from .order_blocks import OrderBlocks  # noqa: E402

TAG_ENTRY, TAG_TARGET, TAG_STOP, TAG_CHECK = "OL entry", "OL target", "OL stop", "OL check"
TAG_NEXT = "OL next close"   # the candle after the entry closed on the wrong side of the signal close
TAG_TIME = "OL time exit"    # level break T2: still behind the entry after N candles
TAG_LADDER = "OL ladder stop"  # ladder: the stop that was moved up to a level the trade reached


def _hm(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


def _windows(spec: str) -> list[tuple[str, str]]:
    """'09:30-11:30, 12:30-14:30' -> [('09:30', '11:30'), ('12:30', '14:30')]"""
    return [tuple(x.strip().split("-", 1)) for x in spec.split(",") if "-" in x]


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
                                   # | line: the previous close was on the near side of the level's band line
                                   #   (Finance Trends E1: "the close must cross that line on this candle")
    timeframe: int = 1             # candle size in minutes that the rule reads
    bar: int = 1                   # minutes per input bar: 1, or 5 on days we only have TradingView 5-minute
                                   #   bars for. With 5 the starting line comes from the 09:15 and 09:20 candles,
                                   #   rules read 5-minute (or larger) candles and fills happen at 5-minute opens
    direction: str = "both"        # both | long | short
    # E1 filters, from the Finance Trends rule book (all off by default)
    entry_min: float = 0.0         # E8: the close at least this many points past the level (0 = just the band)
    entry_max: float = 20.0        # E2/E8: and at most this many (0 = no cap). 20 adopted 2026-12-05 (best of the 2026 search)
    trend: bool = False            # E7: buys only above the day's open, sells only below
    fvg: bool = False              # E5: a fair value gap the trade's way on the signal candle or the 2 before
    fvg_gap: float = 3.0           # E5: smallest gap that counts (points)
    fail_wait: bool = False        # E6: after a stopped trade, wait until price touches a level one step away
    rearm: bool = False            # E11: after a target, that level/side waits for price to touch the level again
    confirm: str = "off"           # E10: off | same: the next candle must agree | follow: go the next candle's way
                                   #   (against the signal it is a bet back to the broken level)
    min_reward: float = 0.0        # skip an entry whose take profit is closer than this (0 = off)
    exit_wait: bool = False        # FT E3: no new entry on the candle that closed a trade
    # resistance / support zones R1-R5 (Finance Trends v3), see sr_zones.py
    sr_zones: bool = False
    sr_block: bool = True          # R3: skip E1 entries whose path crosses a zone with 2 occurrences
    sr_bet: bool = True            # R4: bet the other way on the 3rd occurrence
    # scalp SC1-SC5, see extra_rules.py
    entry_scalp: bool = False
    scalp_range: int = 15          # opening range minutes
    scalp_start: int = 60          # minutes after the open before a breakout can trade
    scalp_tp: float = 15.0
    scalp_sl: float = 15.0
    scalp_guard: str = "flat"      # flat | same | none
    # level break B1-B5 / T1-T5, see extra_rules.py
    entry_lb: bool = False
    lb_direction: str = "color"    # color | fade | break
    lb_target: str = "level"       # level | edge | points
    lb_target_pts: float = 20.0
    lb_after: int = 5              # T2 time exit after this many candles (0 = off)
    lb_stop: float = 0.0           # T3 stop points from the fill (0 = none)
    lb_range_stop: bool = False    # T4
    lb_body_cross: bool = True     # B2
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
    # order block filter (user, 2026-12-07), see order_blocks.py: any entry rule
    ob_filter: bool = False        # a buy needs a live bullish order block that price traded into just before the signal
    ob_timeframe: int = 5          # candle minutes the order blocks are found on
    ob_window: int = 15            # minutes before the signal close in which price must reach the block
    ob_max_age: int = 75           # ignore blocks older than this many of those candles (75 x 5m = one session)
    # 50/15 breakout (user, 2026-12-07): extra E1 conditions, entry windows; all off by default
    body_min: float = 0.0          # E1: the signal candle's body is at least this share of its range (0.55 = 55%; 0 = off)
    swing_cross: int = 0           # E1: price was on the other side of the level within this many minutes before the
                                   #   signal candle ("the swing crossed the level"; 0 = off)
    bos_filter: bool = False       # (user, 2026-12-07, from their 2 Dec trades) a break of structure the trade's way
                                   #   (a sell needs a close below the last swing low) within `bos_window` minutes
    bos_timeframe: int = 1         # candle minutes the swings / breaks are found on (the chart's 1-minute structure)
    bos_window: int = 15           # the break must be at most this many minutes before the signal close
    bos_kind: str = "any"          # any: BOS or CHoCH | bos: only a break in the existing trend (BOS)
    confluence: str = "all"        # all: every filter switched on (E5 FVG, OB) must pass | any: an FVG or an OB is enough
    windows: str = ""              # entry windows on top of entry_from/until, e.g. "09:30-11:30,12:30-14:30" ("" = off)
    # exits
    target: str = "next_level"     # next_level | none
    target_fill: str = "touch"     # touch: LIMIT, filled when a wick reaches it | close: a candle must close at/past it
                                   # | band: a candle must close inside the target level's ±band or beyond (FT X10)
    stop: str = "opposite_level"   # signal_candle (user 2026-12-05): the candle that decided the entry -
                                   #   its low for a buy, its high for a sell. Best of the stops in the 2026 backtest.
                                   # | signal_close: that candle's close +/- stop_offset
                                   # | level: the crossed level itself (FT X2 with stop_on=close, X11 with touch)
                                   # | opposite_level | level_band | points (stop_pts from the entry price)
                                   # 2026-12-05 options search: opposite_level is the adopted default (win 39.7% -> 53.3%)
    stop_on: str = "touch"         # touch: SL-M resting in the API, out at the stop price | close: out when a
                                   # candle closes past it (market at the next open; graded at that close)
    stop_offset: float = 10.0      # signal_close stop: this many points past the close (long below, short above)
    stop_max: float = 0.0          # any stop: never more than this many points from the entry (0 = no cap; FT X12
                                   # "max loss"; the 25-point cap lost slightly more in 2026)
    target_gap: float = 0.0        # take profit this many points before the target level (0 = at the level; adopted 2026-12-05)
    near_target: bool = True       # E1: skip when the signal close is already inside the target level's noise band
    stop_pts: float = 15.0         # for stop = points
    wait_candles: int = 0          # points stop: give the trade this many candles before the stop counts
    check: str = "past_stop"       # at the last waiting candle's close, exit if it is: past_stop | not_in_profit
    hard_stop: str = "opposite_level"  # safety stop while waiting: opposite_level | none
    next_close_exit: bool = True   # exit at market if the first candle after the entry closes worse than the signal
                                   # candle's close (long: lower, short: higher), read on the trade's own candle size
    trail: str = "off"             # trailing stop (user, 2026-12-07): after each candle the stop follows the best price
                                   #   since the entry (long: highest - distance, short: lowest + distance), never back.
                                   #   off | risk: the trade's own starting stop distance | points: `trail_pts`
                                   #   | ladder (user, 2026-12-07): no LIMIT target; when price reaches the take profit
                                   #   the stop moves up to it and the take profit moves one level on, again and again
                                   #   2015-2026 study: lowered the success rate in every setting tried; off by default
    trail_pts: float = 20.0        # trailing distance for trail = points
    stop_order: str = "SL-M"       # SL-M | SL
    sl_buffer: float = 5.0         # SL limit price this far past the trigger
    # execution
    fill: str = "next_open"        # next_open | signal_close
    lots: int = 1                  # lots (futures) or units (small size) per trade
    size: str = "fixed"            # fixed: `lots` each time | max: as many as the free margin allows
    product: str = "MIS"
    # gates
    max_trades: int = 2            # 0 = no daily limit. 2 adopted 2026-12-05 (best of the 2026 options search)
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


def grid_stop(r: Rules, up: bool, L: float, l: float, h: float, c: float) -> float:
    """The stop for a level-grid entry (E1) decided on candle (l, h, c), crossing level L."""
    d = 1 if up else -1
    if r.stop == "signal_close":
        stop = c - d * r.stop_offset
    elif r.stop == "signal_candle":
        stop = l if up else h
    elif r.stop == "points":
        stop = c - d * r.stop_pts            # from the entry (the signal close here; the fill price for trades)
    elif r.stop == "level_band":
        stop = L - d * r.band
    elif r.stop == "level":
        stop = L
    else:
        stop = L - d * r.step
    if r.stop_max and (c - stop) * d > r.stop_max:
        stop = c - d * r.stop_max
    return stop


def entry_signal(o: float, h: float, l: float, c: float, prev_close: float | None, start: float, r: Rules,
                 prev_zone=_FIRST) -> dict | None:
    """E1 on one closed candle. Returns side, crossed level, target and stop, or None.
    prev_zone: the gap between levels of the last real close before this candle (see real_move)."""
    if not r.entry_e1 or c == o:
        return None
    up = c > o
    if r.body_min and h > l and abs(c - o) / (h - l) < r.body_min:     # strong body (50/15 breakout)
        return None
    if (up and r.direction == "short") or (not up and r.direction == "long"):
        return None
    best, via = None, "open"
    if r.cross != "move":
        mode = "open" if r.cross == "open_or_move" else r.cross
        pc = prev_close if prev_close is not None else o
        ref = {"open": o, "prev_close": pc, "line": pc, "wick": l if up else h}[mode]
        shift = r.band if mode == "line" else 0.0     # line: the reference must sit before the band line, not the level
        lo, hi = min(ref, c, l), max(ref, c, h)
        k0, k1 = int((lo - start) // r.step) - 1, int((hi - start) // r.step) + 2
        for k in range(k0, k1):
            L = start + k * r.step
            if up and c >= L + r.band and ref < L + shift:
                best = L if best is None or L > best else best
            if not up and c <= L - r.band and ref > L - shift:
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
    stop = grid_stop(r, up, L, l, h, c)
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
        bm = max(1, int(rules.bar))
        if bm > 1:                              # candles can't be smaller than the bars we have
            up = lambda n: max(bm, -(-int(n) // bm) * bm)
            rules = replace(rules, timeframe=up(rules.timeframe), va_timeframe=up(rules.va_timeframe),
                            ob_timeframe=up(rules.ob_timeframe), bos_timeframe=up(rules.bos_timeframe),
                            entry_scalp=False)  # the scalp reads 1-minute candles
        self.bm = bm
        self.obs = OrderBlocks() if rules.ob_filter else None   # kept across days, like the chart
        self.struct = OrderBlocks() if rules.bos_filter else None   # swings / breaks for the BOS filter
        self.breaks: list[tuple] = []           # (close time, up?, BOS | CHoCH) of each break seen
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
        self._seen_trades = 0                   # broker trades already looked at (E6 / E11)
        self.sr_done: list[dict] = []           # resistance / support zones of earlier days
        self._reset_rule_state()

    def _reset_rule_state(self) -> None:
        """Per-day state of the Finance Trends rules (E5-E11, R1-R5, scalp, level break)."""
        self.tf_o: list[float] = []             # today's closed rule candles
        self.tf_h: list[float] = []
        self.tf_l: list[float] = []
        self.tf_c: list[float] = []
        self.tf_t: list[str] = []               # their start times (ISO)
        self.trackers: tuple | None = None      # R1-R5 (resistance, support)
        self.third = None                       # R4: the zone whose 3rd occurrence this candle was
        self.lb: LevelBreak | None = None
        self.lb_sig: dict | None = None         # level-break signal on this candle
        self.scalp: Scalp | None = None
        self.confirm_wait: dict | None = None   # E10: signal waiting for the next candle
        self.spent: dict[tuple, int] = {}       # E11: (side, level) -> minute its target was reached
        self.retouch: tuple[float, float] | None = None   # E6: (below, above) to touch after a stopped trade
        self.exit_min: int | None = None        # close minute of the candle that last closed one of our trades
        self.market_exits: set = set()          # legs closed by a market order decided on a candle's close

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
            if o.symbol == self.symbol and o.tag in (TAG_TARGET, TAG_STOP, TAG_LADDER) and o.order_type != "MARKET" \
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
        self.sr_done.extend(self.sr_view())
        self._reset_rule_state()
        if self.r.entry_scalp:
            self.scalp = Scalp(self.r)

    def _track_zone(self, close: float, close_min: int) -> None:
        s = self.setup
        if s and s["start"] is not None and close_min > OPEN_MIN + 2 * self.bm:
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
            close_min = ts.hour * 60 + ts.minute + self.bm
            self._feed_ob(close_min)
            if self.scalp is not None:
                self.scalp.on_minute(close_min - 1, row.open, row.high, row.low, row.close, OPEN_MIN)
            if (close_min - OPEN_MIN) % self.r.timeframe == 0:
                self.prev_close = row.close
                self._observe(self._chunk(self.r.timeframe), close_min)
                self._track_zone(row.close, close_min)
            if self.r.entry_va and (close_min - OPEN_MIN) % self.r.va_timeframe == 0:
                self._va_signal(close_min)            # keep the value-area state (no orders while warming)

    def _feed_ob(self, close_min: int) -> None:
        if self.obs is not None and (close_min - OPEN_MIN) % self.r.ob_timeframe == 0:
            self.obs.feed(*self._chunk(self.r.ob_timeframe))
        if self.struct is not None and (close_min - OPEN_MIN) % self.r.bos_timeframe == 0:
            n = len(self.struct.breaks)
            self.struct.feed(*self._chunk(self.r.bos_timeframe))
            t = self.minute_bars[-1][0] + pd.Timedelta(minutes=self.bm)
            for _, up, kind in self.struct.breaks[n:]:
                self.breaks.append((t, up, kind))
            if len(self.breaks) > 200:
                del self.breaks[:-200]

    def _bos_gate(self, sig: dict) -> str | None:
        """BOS filter: the reason to skip, or None (and the break goes into the signal's why)."""
        r = self.r
        t1 = pd.Timestamp(sig["closed_at"])
        t0 = t1 - pd.Timedelta(minutes=r.bos_window)
        buy = sig["side"] == "BUY"
        for t, up, kind in reversed(self.breaks):
            if t <= t0:
                break
            if t <= t1 and up == buy and (r.bos_kind == "any" or kind == "BOS"):
                sig["why"] = f"{sig.get('why', '')}, {kind} {'up' if buy else 'down'} at {t:%H:%M}".lstrip(", ")
                return None
        what = "BOS" if r.bos_kind == "bos" else "break of structure"
        return f"BOS: no {what} {'up' if buy else 'down'} in the last {r.bos_window} min"

    def _ob_gate(self, sig: dict) -> str | None:
        """OB filter: the reason to skip, or None (and the block goes into the signal's why)."""
        r = self.r
        t0 = pd.Timestamp(sig["closed_at"]) - pd.Timedelta(minutes=r.ob_window)
        w = [x for x in self.minute_bars if x[0] >= t0]
        buy = sig["side"] == "BUY"
        b = self.obs.touched(buy, min(x[3] for x in w), max(x[2] for x in w), r.ob_max_age) if w else None
        if b is None:
            return f"OB: no live {'bullish' if buy else 'bearish'} order block reached in the last {r.ob_window} min"
        sig["why"] = f"{sig.get('why', '')}, {'bullish' if buy else 'bearish'} order block {b.bottom:,.2f}–{b.top:,.2f}".lstrip(", ")
        return None

    def _trail(self, h: float, l: float) -> None:
        """Trailing stop: move each open trade's stop behind the best price since its entry (never back)."""
        r = self.r
        if r.trail == "off":
            return
        if r.trail == "ladder":
            return self._ladder(h, l)
        for a in self._open_legs():
            if a["bracket"] or a["stop"] is None or not a["checked"]:
                continue
            d = 1 if a["long"] else -1
            if "trail_dist" not in a:
                a["trail_dist"] = abs(a["entry"] - a["stop"]) if r.trail == "risk" else r.trail_pts
                a["best"] = a["entry"]
            a["best"] = max(a["best"], h) if a["long"] else min(a["best"], l)
            ns = round_tick(a["best"] - d * a["trail_dist"])
            if (ns - a["stop"]) * d <= 0:
                continue
            a["stop"] = ns
            ot = self.b.open_trades.get(self._key(a["leg"]))
            if ot:
                ot.meta["stop"] = ns
            if r.stop_on == "touch":
                self._cancel_exits("trailing stop moved", a["leg"])
                self._rest_exits(a["leg"], ns, a["target"] if r.target_fill == "touch" else None, a["qty"], a["long"])

    def _ladder(self, h: float, l: float) -> None:
        """Ladder (user, 2026-12-07): price reached the take profit, so the stop moves up to it and the take profit
        moves one level on. Checked after the broker played the candle, so this candle still used the old stop."""
        r = self.r
        for a in self._open_legs():
            if a["bracket"] or a["target"] is None or not a["checked"]:
                continue
            d = 1 if a["long"] else -1
            moved = False
            while ((h >= a["target"]) if a["long"] else (l <= a["target"])):
                a["stop"] = a["target"]
                a["target"] = round_tick(a["target"] + d * r.step)
                a["ladder"] = a.get("ladder", 0) + 1
                moved = True
            if not moved:
                continue
            ot = self.b.open_trades.get(self._key(a["leg"]))
            if ot:                              # the trade keeps its first stop / take; the steps are listed
                ot.meta["ladder"] = a["ladder"]
                ot.meta.setdefault("ladder_steps", []).append({"time": self.b.now.isoformat(), "stop": a["stop"],
                                                               "next_take": a["target"]})
            if r.stop_on == "touch":
                self._cancel_exits("ladder: stop moved up to the level reached", a["leg"])
                self._rest_exits(a["leg"], a["stop"], None, a["qty"], a["long"], tag=TAG_LADDER)

    def _maybe_setup(self) -> None:
        if self.setup is None and len(self.minute_bars) >= 2:
            df = pd.DataFrame(self.minute_bars[:2], columns=["ts", "open", "high", "low", "close"])
            self.setup = day_setup(df, self.bm)

    # ---------- main hook ----------
    def on_bar(self, ts: pd.Timestamp, bar: tuple, fills=()) -> None:
        o, h, l, c = bar[:4]
        if self.day != ts.date():
            # a day whose data ends before the square-off time (TradingView days stop at 15:14): an intraday
            # trade must not run into the next morning, so square it off at the last close of its day
            if self.minute_bars and self.r.product == "MIS" and (self._pos() or self.legs or self.pending):
                last_ts, *_x, last_c = self.minute_bars[-1]
                self._flatten(last_ts + pd.Timedelta(minutes=self.bm), last_c, "auto square-off (day end)")
            self._new_day(ts.date())
        self._on_fills(ts, bar, fills)
        self.minute_bars.append((ts, o, h, l, c))
        self._maybe_setup()
        close_min = ts.hour * 60 + ts.minute + self.bm
        self._feed_ob(close_min)
        b = self.b
        b.now = ts + pd.Timedelta(minutes=self.bm)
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
        self._trail(h, l)
        self._closed_trades(close_min)
        # scalp: 1-minute opening-range breakout
        if self.scalp is not None:
            sig = self.scalp.on_minute(close_min - 1, o, h, l, c, OPEN_MIN)
            if sig:
                self._scalp_entry(ts, sig, (o, h, l, c), close_min)
        # evaluate on the close of each `timeframe` candle
        if (close_min - OPEN_MIN) % self.r.timeframe == 0:
            to, th, tl, tc = self._chunk(self.r.timeframe)
            prev = self.prev_close
            self.prev_close = tc
            self._manage(tc)
            self._observe((to, th, tl, tc), close_min)
            self._evaluate(ts, (to, th, tl, tc), prev, close_min)
            self._track_zone(tc, close_min)
        # value-area rules on their own candle size
        if self.r.entry_va and (close_min - OPEN_MIN) % self.r.va_timeframe == 0:
            sig = self._va_signal(close_min)
            if sig and not ((sig["side"] == "BUY" and self.r.direction == "short") or (sig["side"] == "SELL" and self.r.direction == "long")):
                self._enter(ts, sig, self._chunk(self.r.va_timeframe), close_min, self.r.va_timeframe)

    def _chunk(self, n: int) -> tuple:
        chunk = self.minute_bars[-max(1, n // self.bm):]
        return chunk[0][1], max(x[2] for x in chunk), min(x[3] for x in chunk), chunk[-1][4]

    def _va_signal(self, close_min: int) -> dict | None:
        """Feed the closed value-area candle to V1-V4."""
        r = self.r
        n = r.va_timeframe
        if len(self.minute_bars) < n // self.bm:
            return None
        if r.va_profile == "developing":
            if close_min < OPEN_MIN + 60:                       # the first hour builds the profile
                return None
            va = profile(self.minute_bars[:-(n // self.bm)], r.va_bucket, r.va_pct)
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
        self.market_exits.add(a["leg"])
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
            if (close_min - OPEN_MIN) % tf or ts + pd.Timedelta(minutes=self.bm) <= a["since"]:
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
            if a["bracket"]:
                if a["rule"] == "LB" and a["tf"] == r.timeframe:
                    if r.lb_range_stop and a["range_line"] is not None and (close - a["range_line"]) * d <= 0:
                        self._exit_market(a, TAG_STOP, "T4: closed back inside the broken range")   # T4
                    elif r.lb_after and a["candles"] >= r.lb_after and (close - a["entry"]) * d < 0:
                        self._exit_market(a, TAG_TIME, f"T2: behind the entry after {r.lb_after} candles")   # T2
                continue
            if a["target"] is not None and r.target_fill == "close" and (close - a["target"]) * d >= 0:
                self._exit_market(a, TAG_TARGET, "target closed")
                continue
            lt = a.get("level_target")
            if lt is not None and r.target_fill == "band" and (close - (lt - d * r.band)) * d >= 0:
                self._exit_market(a, TAG_TARGET, "closed inside the target level's band")   # FT X10
                continue
            if r.stop_on == "close" and a["checked"] and a["stop"] is not None and (close - a["stop"]) * d <= 0:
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

    # ---------- Finance Trends rules: state fed by every closed rule candle ----------
    def _observe(self, bar, close_min: int) -> None:
        """Append the closed rule candle and step the zone trackers and the level-break watch.
        Runs while warming up too, so the state is right when orders start."""
        o, h, l, c = bar
        r, s = self.r, self.setup
        self.tf_o.append(o)
        self.tf_h.append(h)
        self.tf_l.append(l)
        self.tf_c.append(c)
        self.tf_t.append((pd.Timestamp(self.day) + pd.Timedelta(minutes=close_min - r.timeframe)).isoformat())
        self.third, self.lb_sig = None, None
        if not s or s["start"] is None or close_min <= OPEN_MIN + 2 * self.bm:
            return
        i = len(self.tf_c) - 1
        if r.sr_zones:
            if self.trackers is None:
                self.trackers = tuple(ZoneTracker(res, s["start"], self.tf_h, self.tf_l, self.tf_c, r.step, r.band)
                                      for res in (True, False))
            self._blockers = [z for tr in self.trackers for z in tr.active.values() if z.confirmed]   # R3: before this candle
            for tr in self.trackers:
                z = tr.step(i)
                self.third = self.third or z
        if r.entry_lb:
            if self.lb is None:
                self.lb = LevelBreak(r, s["start"])
            self.lb_sig = self.lb.on_candle(o, h, l, c)

    def sr_view(self) -> list[dict]:
        """Today's resistance / support zones (2+ occurrences) for the chart."""
        if not self.trackers or not self.tf_t:
            return []
        return [z.as_dict(self.tf_t) for tr in self.trackers for z in tr.zones()]

    def _closed_trades(self, close_min: int) -> None:
        """E6 and E11 look at how each of our trades ended."""
        r, trades = self.r, self.b.trades
        new, self._seen_trades = trades[self._seen_trades:], len(trades)
        for t in new:
            if t.symbol != self.symbol or t.entry_tag != TAG_ENTRY:
                continue
            if t.meta.get("leg") not in self.market_exits:            # a resting target / stop filled in this candle
                self.exit_min = close_min
            rule, lvl = t.meta.get("rule"), t.meta.get("level")
            if r.rearm and rule == "E1" and t.exit_reason == TAG_TARGET and lvl is not None:
                self.spent[("BUY" if t.direction == "LONG" else "SELL", lvl)] = close_min
            if r.fail_wait and t.exit_reason in (TAG_STOP, TAG_CHECK):
                mid = lvl if rule == "E1" and lvl is not None else t.entry_price
                self.retouch = (mid - r.step, mid + r.step)

    def _fvg(self, i: int) -> str | None:
        """E5: direction of the fair value gap candles i-2..i leave, if any."""
        if i < 2:
            return None
        if self.tf_l[i] - self.tf_h[i - 2] >= self.r.fvg_gap:
            return "BUY"
        if self.tf_l[i - 2] - self.tf_h[i] >= self.r.fvg_gap:
            return "SELL"
        return None

    def _evaluate(self, ts, bar, prev, close_min) -> None:
        r = self.r
        s = self.setup
        if not s or s["start"] is None:                                   # 1. setup gate
            return
        if close_min <= OPEN_MIN + 2 * self.bm:                                     # opening candles set the line
            return
        o, h, l, c = bar
        tf = r.timeframe
        for key, m in list(self.spent.items()):                            # E11: back at the level -> live again
            if m < close_min and (h >= key[1] if key[0] == "SELL" else l <= key[1]):
                del self.spent[key]
        if self.retouch and (l <= self.retouch[0] + r.target_gap or h >= self.retouch[1] - r.target_gap):
            self.retouch = None                                            # E6 released

        # E10: the candle after a signal decides
        w, self.confirm_wait = self.confirm_wait, None
        if w is not None:
            col = colour(o, c)
            buy = col == "green"
            if col != "doji" and buy == (w["side"] == "BUY"):
                L = w["level"]
                stop = grid_stop(r, buy, L, l, h, c)
                take = None if w["target"] is None else w["target"] - (1 if buy else -1) * r.target_gap
                self._enter(ts, {**w, "close": c, "stop": round(stop, 2), "candle_stop": round(l if buy else h, 2),
                                 "take": None if take is None else round(take, 2),
                                 "why": w["why"] + ", next candle agreed"}, bar, close_min, tf)
                return
            if col != "doji" and r.confirm == "follow":
                d = 1 if buy else -1
                L = w["level"]
                stop = L - d * r.step                                      # the next level the other way
                if r.stop_max and (c - stop) * d > r.stop_max:
                    stop = c - d * r.stop_max
                self._enter(ts, {**w, "side": "BUY" if buy else "SELL", "rule": "E10", "close": c, "target": L,
                                 "take": round(L - d * r.target_gap, 2), "stop": round(stop, 2), "candle_stop": None,
                                 "why": f"next candle went {col} against the {w['side'].lower()} signal: back to {L:,.2f}"},
                            bar, close_min, tf)
                return
            self._log(w, "skipped", reason=f"E10: the next candle was {col}, no entry")

        # R4: 3rd occurrence at a resistance / support zone
        if self.third is not None and r.sr_bet:
            z = self.third
            buy = not z.res
            d = 1 if buy else -1
            tgt = c + d * r.step
            self._enter(ts, {"side": "BUY" if buy else "SELL", "rule": "R4", "level": round(z.edge, 2), "close": c,
                             "target": round(tgt, 2), "take": round(tgt - d * r.target_gap, 2), "stop": round(z.edge, 2),
                             "hard_stop": None, "k": None,
                             "why": f"3rd push into the {'resistance' if z.res else 'support'} {z.bottom:,.2f}–{z.top:,.2f}"},
                        bar, close_min, tf)
            return

        if self.lb_sig is not None:                                        # level break
            self._enter(ts, self.lb_sig, bar, close_min, tf)

        sig = entry_signal(*bar, prev, s["start"], r, self.prev_zone)
        if not sig:
            return
        sig = {**sig, "rule": "E1"}
        skip = self._e1_filter(sig, bar, close_min)
        if skip:
            return self._log({**sig, "time": (ts + pd.Timedelta(minutes=self.bm - tf)).isoformat(),
                              "closed_at": (ts + pd.Timedelta(minutes=self.bm)).isoformat()}, "skipped", reason=skip)
        if r.confirm != "off":                                             # E10: wait for the next candle
            self.confirm_wait = {**sig, "time": (ts + pd.Timedelta(minutes=self.bm - tf)).isoformat(),
                                 "closed_at": (ts + pd.Timedelta(minutes=self.bm)).isoformat()}
            return
        self._enter(ts, sig, bar, close_min, tf)

    def _e1_filter(self, sig: dict, bar, close_min: int) -> str | None:
        """Finance Trends E1 filters (R3, E11, E7, E5, E2/E8). The reason to skip, or None."""
        r = self.r
        o, h, l, c = bar
        buy = sig["side"] == "BUY"
        L = sig["level"]
        if r.sr_zones and r.sr_block and sig["target"] is not None:      # R3
            for z in getattr(self, "_blockers", []):
                if z.res == buy and z.blocks(c, sig["target"]):
                    return (f"R3: {'resistance' if z.res else 'support'} {z.bottom:,.2f}–{z.top:,.2f} has 2 "
                            "occurrences, waiting for the 3rd")
        if (sig["side"], L) in self.spent:                                 # E11
            return f"E11: {sig['side'].lower()} on {L:,.2f} already reached its target; waiting for a touch of {L:,.2f}"
        if r.trend and self.minute_bars:                                   # E7
            day_open = self.minute_bars[0][1]
            if (c <= day_open) if buy else (c >= day_open):
                return f"E7: against the day, close {c:,.2f} is {'not above' if buy else 'not below'} the open {day_open:,.2f}"
        if r.swing_cross:                                                  # the swing crossed the level
            t0 = self.minute_bars[-1][0] + pd.Timedelta(minutes=self.bm - r.timeframe - r.swing_cross)
            w = [x for x in self.minute_bars if x[0] >= t0]
            if w and ((min(x[3] for x in w) >= L) if buy else (max(x[2] for x in w) <= L)):
                return (f"Swing: price wasn't {'below' if buy else 'above'} {L:,.2f} in the {r.swing_cross} min "
                        "before the signal candle")
        if r.fvg:                                                          # E5
            i = len(self.tf_c) - 1
            if all(self._fvg(i - k) != sig["side"] for k in range(3)):
                if not (r.confluence == "any" and r.ob_filter):
                    return f"E5: no {'bullish' if buy else 'bearish'} fair value gap on this candle or the 2 before"
                sig["fvg_ok"] = False                                      # an order block can still let it in
            else:
                sig["fvg_ok"] = True
                sig["why"] = f"{sig.get('why', '')}, {'bullish' if buy else 'bearish'} fair value gap".lstrip(", ")
        dist = abs(c - L)                                                  # E2 / E8
        if (r.entry_min and dist < r.entry_min) or (r.entry_max and dist > r.entry_max):
            lo_ = f"{r.entry_min:g}" if r.entry_min else f"{r.band:g}"
            hi_ = f"{r.entry_max:g}" if r.entry_max else "any"
            return f"E8: closed {dist:.1f} pts past the level, outside the {lo_}–{hi_} window"
        return None

    def _scalp_entry(self, ts, sig: dict, bar, close_min: int) -> None:
        """SC5 guard and one scalp at a time, then the usual gates."""
        r = self.r
        sig = {**sig, "time": ts.isoformat(), "closed_at": (ts + pd.Timedelta(minutes=self.bm)).isoformat()}
        open_ = self._open_legs()
        if any(a.get("rule") == "SC" for a in open_):
            return self._log(sig, "skipped", reason="SC: a scalp is already open")
        others = [a for a in open_ if a.get("rule") != "SC"]
        if others and r.scalp_guard == "flat":
            return self._log(sig, "skipped", reason="SC5: another trade is open")
        if others and r.scalp_guard == "same" and any(a["long"] != (sig["side"] == "BUY") for a in others):
            return self._log(sig, "skipped", reason="SC5: against the open trade")
        self._enter(ts, sig, bar, close_min, 1)

    def _enter(self, ts, sig, bar, close_min, tf) -> None:
        """Gates 2-7 and the entry order, for a signal from any entry rule."""
        r, b = self.r, self.b
        sig = {**sig, "time": (ts + pd.Timedelta(minutes=self.bm) - pd.Timedelta(minutes=tf)).isoformat(),
               "closed_at": (ts + pd.Timedelta(minutes=self.bm)).isoformat()}
        if not (_hm(r.entry_from) <= close_min <= _hm(r.entry_until)):   # 2. time gate
            return self._log(sig, "skipped", reason="outside entry hours")
        if r.windows and not any(_hm(a) <= close_min <= _hm(b) for a, b in _windows(r.windows)):
            return self._log(sig, "skipped", reason=f"outside the entry windows ({r.windows})")
        if self.sessions:                                                 # 3. session gate
            from .sessions import session_index
            if session_index(self.sessions, close_min) is None:
                return self._log(sig, "skipped", reason="outside session")
        if self.obs is not None:                                          # OB filter (user, 2026-12-07)
            skip = self._ob_gate(sig)
            if skip and r.confluence == "any" and sig.get("fvg_ok"):
                skip = None                                               # the fair value gap is enough
            elif skip and sig.get("fvg_ok") is False:
                skip = f"no fair value gap, and {skip}"
            if skip:
                return self._log(sig, "skipped", reason=skip)
        if self.struct is not None:                                       # BOS filter (user, 2026-12-07)
            skip = self._bos_gate(sig)
            if skip:
                return self._log(sig, "skipped", reason=skip)
        want = 1 if sig["side"] == "BUY" else -1
        if r.exit_wait and self.exit_min == close_min:                    # FT E3: not on the exit candle
            return self._log(sig, "skipped", reason="a trade closed on this candle")
        if self.retouch is not None:                                      # E6: wait after a stopped trade
            return self._log(sig, "skipped", reason=f"E6: after a stopped trade, waiting for {self.retouch[0]:,.2f} or {self.retouch[1]:,.2f} to be touched")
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
            if sig["stop"] is not None and ((want > 0 and c < sig["stop"]) or (want < 0 and c > sig["stop"])):
                return self._log(sig, "skipped", reason="close already past the stop")
        t = sig.get("target")                                             # 7. near target (user, 2026-12-05)
        if r.near_target and sig.get("rule", "E1") == "E1" and t is not None and (t - c) * want < r.band:
            return self._log(sig, "skipped", reason=f"inside the next level's ±{r.band:g} zone ({abs(t - c):.1f} pts to target)")
        tk = sig.get("take", t)                                           # 8. min reward (FT working strategy E7)
        if r.min_reward and tk is not None and (tk - c) * want < r.min_reward:
            return self._log(sig, "skipped", reason=f"take profit only {(tk - c) * want:.1f} pts away (min {r.min_reward:g})")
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

    def _rest_exits(self, leg: int, stop: float | None, target: float | None, qty: int, long_: bool,
                    tag: str = TAG_STOP) -> None:
        """Resting exit orders for one trade, linked one-cancels-other: SL-M (or SL) stop and LIMIT target."""
        r, b = self.r, self.b
        side = "SELL" if long_ else "BUY"
        oco = b.new_oco()
        ltp = b.ltp.get(self.symbol)
        meta = {"leg": leg}
        if stop is not None:
            if ltp is not None and ((long_ and ltp <= stop) or (not long_ and ltp >= stop)):   # already through it
                b.close_leg(self.symbol, r.product, leg, b.now, ltp, reason=tag)
                return
            if r.stop_order == "SL":
                px = stop - r.sl_buffer if long_ else stop + r.sl_buffer
                so = b.place_order(self.symbol, side, qty, "SL", r.product, price=px, trigger=stop, tag=tag, oco=oco, meta=meta)
            else:
                so = b.place_order(self.symbol, side, qty, "SL-M", r.product, trigger=stop, tag=tag, oco=oco, meta=meta)
            if so.status == "REJECTED":
                b.close_leg(self.symbol, r.product, leg, b.now, ltp, reason=tag)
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
        rule = p.get("rule", "E1")
        e1 = rule == "E1"                                               # value-area trades keep their wick stop
        bracket = rule in ("SC", "LB")                                  # own exits, from the fill (Finance Trends)
        stop = round_tick(f.price - d * r.stop_pts) if (e1 and r.stop == "points") else p["stop"]   # points: from the fill
        if e1 and r.stop == "signal_candle" and p.get("candle_stop") is not None:
            stop = p["candle_stop"]                                     # the trigger candle's low / high
        if e1 and r.stop == "signal_close":
            stop = round_tick(p["close"] - d * r.stop_offset)
        if rule == "SC":
            stop = round_tick(f.price - d * r.scalp_sl)
        if rule == "LB":
            stop = round_tick(f.price - d * r.lb_stop) if r.lb_stop else None
        if stop is not None and not bracket and r.stop_max and (f.price - stop) * d > r.stop_max:
            stop = round_tick(f.price - d * r.stop_max)                 # never more than stop_max from the fill
        if rule == "SC":
            take = round_tick(f.price + d * r.scalp_tp)
        elif rule == "LB":
            take = round_tick(f.price + d * r.lb_target_pts) if r.lb_target == "points" else p["target"]
        else:
            take = p.get("take") if p.get("take") is not None else (
                None if p["target"] is None else round_tick(p["target"] - d * r.target_gap))
        waiting = e1 and r.stop == "points" and r.wait_candles > 0
        leg = p["leg"]
        ot = b.open_trades.get(self._key(leg))
        if ot:
            ot.meta["stop"] = stop                                      # the real stop, from the fill
            ot.meta["take"] = take
            ot.meta["hard_stop"] = p.get("hard_stop") if waiting else None
        self.legs[leg] = {"leg": leg, "long": long_, "entry": f.price, "qty": f.qty, "stop": stop, "target": take,
                          "level_target": p["target"], "rule": rule, "bracket": bracket, "range_line": p.get("range_line"),
                          "candles": 0, "checked": not waiting, "done": False,
                          "signal_close": p.get("close"), "tf": p.get("tf", r.timeframe), "since": f.ts,
                          "next_checked": bracket or not r.next_close_exit}
        first_stop = p.get("hard_stop") if waiting else stop          # while waiting only the safety stop rests
        if r.stop_on == "close" and not waiting and not bracket:
            first_stop = None                                           # the stop is checked on each close instead
        rest_take = (bracket or r.target_fill == "touch") and not (r.trail == "ladder" and not bracket)
        self._rest_exits(leg, first_stop, take if rest_take else None, f.qty, long_)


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
    return {"signals": signals, "trades": trades, "predictions": prediction_stats(signals),
            "sr_zones": [*t.sr_done, *t.sr_view()]}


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
    bm = max(1, int(rules.bar))
    if bm > 1:
        up = lambda n: max(bm, -(-int(n) // bm) * bm)
        rules = replace(rules, timeframe=up(rules.timeframe), va_timeframe=up(rules.va_timeframe))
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
        rule = str(s.get("rule", "E1"))
        bracket = rule in ("SC", "LB")               # their own exits: touch target and stop
        tgt = s.get("take") if s.get("take") is not None else s.get("target")   # take profit: target_gap before the level
        waiting = rules.stop == "points" and rules.wait_candles > 0 and rule == "E1"
        live_stop = s.get("hard_stop") if waiting else stop       # what can stop us out right now
        candles, checked = 0, not waiting
        next_tf = rules.va_timeframe if rule.startswith("V") else bm if rule == "SC" else rules.timeframe
        next_done = bracket or not rules.next_close_exit
        fill_mode = "touch" if bracket else rules.target_fill
        band_line = None if s.get("target") is None else s["target"] - d * rules.band
        mfe = mae = 0.0
        outcome, at, pts = None, None, 0.0
        for row in g.itertuples(index=False):
            fav = (row.high - ref) if long_ else (ref - row.low)
            adv = (ref - row.low) if long_ else (row.high - ref)
            mfe, mae = max(mfe, fav), max(mae, adv)
            by_close = rules.stop_on == "close" and checked and not bracket
            hit_stop = live_stop is not None and not by_close and (row.low <= live_stop if long_ else row.high >= live_stop)
            hit_tgt = tgt is not None and fill_mode == "touch" and (row.high >= tgt if long_ else row.low <= tgt)
            if hit_stop:
                outcome, at, pts = "wrong", row.ts, (live_stop - ref) * d
                break
            if hit_tgt:
                outcome, at, pts = "right", row.ts, abs(tgt - ref)
                break
            if not next_done and (row.ts.hour * 60 + row.ts.minute + bm - OPEN_MIN) % next_tf == 0:
                next_done = True                 # next-candle exit: the first candle after the signal
                if (row.close - ref) * d < 0:
                    outcome, at, pts = "wrong", row.ts, (row.close - ref) * d
                    break
            if (row.ts.hour * 60 + row.ts.minute + bm - OPEN_MIN) % rules.timeframe == 0:   # a candle closed
                candles += 1
                if tgt is not None and fill_mode == "close" and (row.close - tgt) * d >= 0:
                    outcome, at, pts = "right", row.ts, (row.close - ref) * d
                    break
                if band_line is not None and fill_mode == "band" and (row.close - band_line) * d >= 0:
                    outcome, at, pts = "right", row.ts, (row.close - ref) * d
                    break
                if by_close and stop is not None and (row.close - stop) * d <= 0:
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
                  "minutes": int((at - t0).total_seconds() // 60) + bm if at is not None else None})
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
