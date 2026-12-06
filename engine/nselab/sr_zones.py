"""Resistance / support at the level band lines (rules R1-R5), from the Finance Trends rule book (v3).

Resistance (support is the exact mirror, using lows and the -band lines):
  R1  Occurrence: a candle pushes up (its high is at least the previous candle's high), its high goes
      0-`pierce` pts past a level's +band line, and the very next candle closes more than `reject` pts
      below that high. The occurrence belongs to that line. The opening candles don't count.
  R2  The 1st occurrence is only marked once a 2nd happens on the same line. Between occurrences price
      must drop back fully below the line. The zone runs from the line up to the highest occurrence high.
  R3  While a line has 2 occurrences, E1 entries whose path to the target crosses the zone are skipped.
  R4  3rd occurrence: price pushes past the line again -> bet the other way at that candle's close
      (SELL at resistance, BUY at support). Target one level away from the entry; stop at the zone's
      highest high (lowest low for support).
  R5  A candle closing beyond the zone's extreme breaks it, and the count starts over.

Candles are fed one at a time (`step(i)` after appending candle i to the shared lists), so the same
tracker works in a backtest, a replay and live.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from math import ceil, floor

REJECTION = 5.0   # R1: the next candle must close this far back from the occurrence's extreme
MAX_PIERCE = 20.0  # R1: the extreme may go at most this far past the line
FIRST_CANDLE = 2  # R1: skip the opening combo candles


@dataclass
class Occurrence:
    i: int
    price: float
    n: int


@dataclass
class Zone:
    res: bool
    level: float
    line: float
    occurrences: list[Occurrence] = field(default_factory=list)
    armed: bool = True
    end: str = "open"          # open | third | broken
    end_i: int | None = None

    @property
    def edge(self) -> float:
        prices = [o.price for o in self.occurrences]
        return max(prices) if self.res else min(prices)

    @property
    def top(self) -> float:
        return self.edge if self.res else self.line

    @property
    def bottom(self) -> float:
        return self.line if self.res else self.edge

    @property
    def confirmed(self) -> bool:
        return len(self.occurrences) >= 2

    def pierced_by(self, h: float, lo: float) -> bool:
        return h >= self.line if self.res else lo <= self.line

    def broken_by(self, c: float) -> bool:
        return c > self.edge if self.res else c < self.edge

    def back_on_side(self, h: float, lo: float) -> bool:
        return h < self.line if self.res else lo > self.line

    def blocks(self, entry: float, target: float) -> bool:
        lo, hi = sorted((entry, target))
        return self.bottom <= hi and self.top >= lo

    def as_dict(self, times: list) -> dict:
        return {"kind": "resistance" if self.res else "support", "top": round(self.top, 2), "bottom": round(self.bottom, 2),
                "level": round(self.level, 2), "end": self.end,
                "start": times[self.occurrences[0].i], "until": times[self.end_i] if self.end_i is not None else times[-1],
                "occurrences": [{"time": times[o.i], "price": round(o.price, 2), "n": o.n} for o in self.occurrences]}


class ZoneTracker:
    """One side's zones (resistance or support), keyed by grid line. h, lo, c are lists that grow by one
    candle before each step()."""

    def __init__(self, res: bool, anchor: float, h: list, lo: list, c: list, step: float = 50.0, band: float = 15.0,
                 reject: float = REJECTION, pierce: float = MAX_PIERCE):
        self.res, self.anchor = res, anchor
        self.h, self.lo, self.c = h, lo, c
        self.step_pts, self.band, self.reject, self.pierce = step, band, reject, pierce
        self.active: dict[int, Zone] = {}
        self.closed: list[Zone] = []

    def _zone(self, k: int) -> Zone:
        z = self.active.get(k)
        if z is None:
            level = self.anchor + k * self.step_pts
            z = self.active[k] = Zone(self.res, level, level + self.band if self.res else level - self.band)
        return z

    def _line_k(self, extreme: float) -> int:
        if self.res:
            return floor((extreme - self.band - self.anchor) / self.step_pts)
        return ceil((extreme + self.band - self.anchor) / self.step_pts)

    def _end(self, k: int, z: Zone, end: str, i: int) -> None:
        z.end, z.end_i = end, i
        del self.active[k]
        if z.confirmed:
            self.closed.append(z)

    def step(self, i: int) -> Zone | None:
        """Process candle i. Returns the zone when candle i is its 3rd occurrence (R4)."""
        h, lo, c = self.h, self.lo, self.c
        third: Zone | None = None
        for k, z in list(self.active.items()):
            if z.occurrences and z.broken_by(c[i]):                       # R5
                self._end(k, z, "broken", i)
            elif z.confirmed and z.armed and z.pierced_by(h[i], lo[i]):   # R4
                z.occurrences.append(Occurrence(i, float(h[i] if self.res else lo[i]), 3))
                self._end(k, z, "third", i)
                third = third or z
        p = i - 1                                                         # R1/R2: was candle p an occurrence?
        if p >= FIRST_CANDLE:
            extreme = float(h[p] if self.res else lo[p])
            pushed = h[p] >= h[p - 1] if self.res else lo[p] <= lo[p - 1]
            rejected = c[i] < extreme - self.reject if self.res else c[i] > extreme + self.reject
            k = self._line_k(extreme)
            line = self.anchor + k * self.step_pts + (self.band if self.res else -self.band)
            if pushed and rejected and abs(extreme - line) <= self.pierce:
                z = self._zone(k)
                if z.armed and len(z.occurrences) < 2 and z is not third:
                    z.occurrences.append(Occurrence(p, extreme, len(z.occurrences) + 1))
                    z.armed = False
        for z in self.active.values():
            if not z.armed and z.back_on_side(h[i], lo[i]):
                z.armed = True
        return third

    def blocking(self, entry: float, target: float) -> Zone | None:
        """R3: a line with 2 occurrences whose zone lies on the path to the target."""
        return next((z for z in self.active.values() if z.confirmed and z.blocks(entry, target)), None)

    def zones(self) -> list[Zone]:
        """Every zone that reached a 2nd occurrence so far today."""
        return sorted([*self.closed, *(z for z in self.active.values() if z.confirmed)], key=lambda z: z.occurrences[0].i)
