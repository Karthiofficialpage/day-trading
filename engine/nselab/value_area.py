"""Value area: the profile of where the market spent its time, and the trades it gives.

Our NIFTY data is the index, which has no traded volume (the CSV's volume column is all 0), so the profile
counts time instead of contracts: every 1-minute candle adds one to each price row its range covered. That
is Market Profile's time-at-price, the usual stand-in when volume isn't there; long rows are prices the
market accepted, thin rows are prices it rejected and ran through.

  POC  point of control, the longest row: the session's fairest price
  VA   value area, the rows around the POC that hold `pct`% (70) of the profile
  VAH / VAL  its top and bottom

Rules (each read on the close of a `timeframe`-minute candle, 5 by default):
  V1 rejection at VAL   a candle wicks below VAL and closes back inside value -> BUY.
                        Not the first touch: only the close back inside counts. Stop under the wick.
  V2 rejection at VAH   the mirror: wick above VAH, close back inside -> SELL, stop above the wick.
  V3 acceptance         `hold` candle closes in a row outside value (two 5-minute closes) = acceptance:
                        value moves with price and the old edge flips (VAH becomes support, VAL resistance).
                        The V1/V2 rejection rule then trades from the flipped edge, in the new direction.
  V4 failed breakout    a close outside value that can't hold (the next close is back inside) = rejection:
                        trade back in, stop past the poke's extreme, target the other side of value.
A level is never a trade on its own; acceptance or rejection decides.
"""
from __future__ import annotations

import math

import pandas as pd


def profile(bars, bucket: float = 5.0, pct: float = 70.0) -> dict | None:
    """Time-at-price profile of 1-minute bars (an iterable of (ts, o, h, l, c) or a DataFrame)."""
    if isinstance(bars, pd.DataFrame):
        bars = list(bars[["ts", "open", "high", "low", "close"]].itertuples(index=False, name=None))
    if not bars:
        return None
    rows: dict[int, int] = {}
    for _, _o, h, l, _c in bars:
        for k in range(math.floor(l / bucket), math.floor(h / bucket) + 1):
            rows[k] = rows.get(k, 0) + 1
    keys = sorted(rows)
    counts = [rows[k] for k in keys]
    mid = (keys[0] + keys[-1]) / 2
    poc_i = max(range(len(keys)), key=lambda i: (counts[i], -abs(keys[i] - mid)))
    total = sum(counts)
    lo = hi = poc_i
    inside = counts[poc_i]
    while inside < total * pct / 100 and (lo > 0 or hi < len(keys) - 1):
        up = counts[hi + 1] if hi < len(keys) - 1 else -1
        dn = counts[lo - 1] if lo > 0 else -1
        if up >= dn:
            hi += 1
            inside += counts[hi]
        else:
            lo -= 1
            inside += counts[lo]
    return {
        "poc": round((keys[poc_i] + 0.5) * bucket, 2),      # middle of the POC row
        "vah": round((keys[hi] + 1) * bucket, 2),            # top of the highest value row
        "val": round(keys[lo] * bucket, 2),                  # bottom of the lowest value row
        "bucket": bucket,
        "rows": [{"price": round(k * bucket, 2), "count": n} for k, n in zip(keys, counts)],
        "minutes": len(bars),
    }


def next_level(price: float, start: float | None, step: float, up: bool) -> float:
    """The next line of the level grid beyond `price` (starting line grid, or round numbers on a doji day)."""
    base = start if start is not None else 0.0
    k = (price - base) / step
    k = math.floor(k) + 1 if up else math.ceil(k) - 1
    return round(base + k * step, 2)


class ValueArea:
    """The V1-V4 state machine for one day. Feed it each closed candle; it returns a signal or None."""

    def __init__(self, va: dict, rules):
        self.va, self.r = va, rules
        self.out: str | None = None       # "above" / "below" while closes sit outside value
        self.hold = 0
        self.extreme: float | None = None  # furthest the poke went
        self.accepted: str | None = None   # value moved: "above" / "below"

    def update(self, va: dict) -> None:   # developing profile: the edges move during the day
        self.va = va

    def _sig(self, side, rule, level, stop, target, close, why):
        return {"side": side, "rule": rule, "level": round(level, 2), "stop": round(stop, 2),
                "target": None if target is None else round(target, 2), "hard_stop": None, "close": close,
                "k": None, "why": why, "va": {k: self.va[k] for k in ("poc", "vah", "val")}}

    def on_candle(self, o: float, h: float, l: float, c: float, start: float | None) -> dict | None:
        r, va = self.r, self.va
        vah, val, poc = va["vah"], va["val"], va["poc"]
        buf, step = r.va_stop_buffer, r.step
        # the nearest level line beyond the close, however close: a right prediction and net points
        # matter more than a far target
        lvl = lambda up: next_level(c, start, step, up)  # noqa: E731
        # V3: value has moved; the old edge is now support (above) or resistance (below)
        if self.accepted == "above":
            if r.va_accept and l <= vah < c:
                return self._sig("BUY", "V3", vah, l - buf, lvl(True), c, "accepted above value: VAH held as support")
            return None
        if self.accepted == "below":
            if r.va_accept and h >= val > c:
                return self._sig("SELL", "V3", val, h + buf, lvl(False), c, "accepted below value: VAL held as resistance")
            return None
        side = "above" if c > vah else "below" if c < val else None
        if side:                                              # closed outside value
            if self.out == side:
                self.hold += 1
            else:
                self.out, self.hold, self.extreme = side, 1, None
            ext = h if side == "above" else l
            self.extreme = ext if self.extreme is None else (max(self.extreme, ext) if side == "above" else min(self.extreme, ext))
            if self.hold >= r.va_hold:
                self.accepted = side
            return None
        # closed inside value
        if self.out:                                          # V4: poked out and couldn't hold
            was, ext = self.out, self.extreme
            self.out, self.hold, self.extreme = None, 0, None
            if not r.va_failed:
                return None
            if was == "above":
                return self._sig("SELL", "V4", vah, ext + buf, val if r.va_target == "poc" else lvl(False), c,
                                 "closed above VAH but couldn't hold")
            return self._sig("BUY", "V4", val, ext - buf, vah if r.va_target == "poc" else lvl(True), c,
                             "closed below VAL but couldn't hold")
        if r.va_reject and l < val < c:                       # V1
            return self._sig("BUY", "V1", val, l - buf, poc if r.va_target == "poc" else lvl(True), c,
                             "wick below VAL, closed back inside value")
        if r.va_reject and h > vah > c:                       # V2
            return self._sig("SELL", "V2", vah, h + buf, poc if r.va_target == "poc" else lvl(False), c,
                             "wick above VAH, closed back inside value")
        return None


def day_profiles(df: pd.DataFrame, bucket: float = 5.0, pct: float = 70.0, mode: str = "prev_day") -> list[dict]:
    """The profile each day trades against, for the chart. prev_day: yesterday's full session, drawn over
    today. developing: today's own profile so far."""
    out = []
    prev = None
    for d, g in df.groupby(df["ts"].dt.date, sort=True):
        src = prev if mode == "prev_day" else g
        p = profile(src, bucket, pct) if src is not None and len(src) else None
        if p:
            out.append({"date": d.isoformat(), "source": (src["ts"].iloc[0].date().isoformat()), "mode": mode, **p})
        prev = g
    return out
