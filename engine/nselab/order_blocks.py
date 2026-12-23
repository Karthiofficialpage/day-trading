"""Order blocks, fed one closed candle at a time (no look-ahead), for the OB entry filter.

Same rules as the chart's market-structure layer (web/components/charts/smc.ts, ported from Market Lab):
  Swing      a candle whose high is the highest of the `n` candles each side (2); lows mirror it.
             Known only `n` candles later.
  Break      a close above the last confirmed swing high (or below the last swing low). Each swing breaks once.
  Block      for every break, the last opposite-colour candle in the 15 before the breaking candle
             (for an up break, the last red candle). Zone = its low..high.
  Broken     a later close through the far side of the zone. A broken block no longer counts.

OB filter (user, 2026-12-07): a buy needs a live bullish block that price traded into in the last
`ob_window` minutes before the signal close; a sell needs a bearish one. Blocks older than `ob_max_age`
candles are ignored.
"""
from __future__ import annotations

from dataclasses import dataclass

LOOKBACK = 15


@dataclass
class Block:
    bull: bool
    top: float
    bottom: float
    k: int              # index of the breaking candle
    kind: str           # BOS | CHoCH
    broken: bool = False


class OrderBlocks:
    def __init__(self, n: int = 2, keep: int = 400):
        self.n, self.keep = n, keep
        self.o: list[float] = []
        self.h: list[float] = []
        self.l: list[float] = []
        self.c: list[float] = []
        self.base = 0                     # absolute index of self.o[0] (old candles are trimmed)
        self.hi: tuple[float, int] | None = None   # last confirmed swing high (price, abs index)
        self.lo: tuple[float, int] | None = None
        self.used_hi: int | None = None
        self.used_lo: int | None = None
        self.trend = 0
        self.blocks: list[Block] = []
        self.breaks: list[tuple[int, bool, str]] = []   # (abs index of the breaking candle, up?, BOS | CHoCH)

    @property
    def i(self) -> int:
        """Absolute index of the last candle fed."""
        return self.base + len(self.c) - 1

    def feed(self, o: float, h: float, l: float, c: float) -> None:
        self.o.append(o); self.h.append(h); self.l.append(l); self.c.append(c)
        n, i = self.n, len(self.c) - 1
        # a candle n back can now be confirmed as a swing
        j = i - n
        if j >= n:
            if self.h[j] >= max(self.h[j - n:j + n + 1]):
                self.hi = (self.h[j], self.base + j)
            if self.l[j] <= min(self.l[j - n:j + n + 1]):
                self.lo = (self.l[j], self.base + j)
        # blocks broken by this close
        for b in self.blocks:
            if not b.broken and ((c < b.bottom) if b.bull else (c > b.top)):
                b.broken = True
        # a break of structure on this close
        brk = None
        if self.hi and c > self.hi[0] and self.used_hi != self.hi[1]:
            brk, self.used_hi, kind = True, self.hi[1], "CHoCH" if self.trend < 0 else "BOS"
            self.trend = 1
        elif self.lo and c < self.lo[0] and self.used_lo != self.lo[1]:
            brk, self.used_lo, kind = False, self.lo[1], "CHoCH" if self.trend > 0 else "BOS"
            self.trend = -1
        if brk is not None:
            self.breaks.append((self.base + i, brk, kind))
            for m in range(i - 1, max(i - LOOKBACK, 0), -1):
                if (self.c[m] < self.o[m]) if brk else (self.c[m] > self.o[m]):
                    self.blocks.append(Block(brk, self.h[m], self.l[m], self.base + i, kind))
                    break
        # trim
        if len(self.c) > self.keep:
            cut = len(self.c) - self.keep
            del self.o[:cut], self.h[:cut], self.l[:cut], self.c[:cut]
            self.base += cut
            self.blocks = [b for b in self.blocks if not b.broken and b.k >= self.base]
            self.breaks = [x for x in self.breaks if x[0] >= self.base]

    def touched(self, bull: bool, lo: float, hi: float, max_age: int) -> Block | None:
        """The newest live block on that side whose zone the price range lo..hi reached."""
        for b in reversed(self.blocks):
            if b.bull != bull or b.broken or self.i - b.k > max_age:
                continue
            if lo <= b.top and hi >= b.bottom:
                return b
        return None
