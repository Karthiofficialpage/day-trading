"""Two more entry sets from the Finance Trends engine, fed one closed candle at a time.

Scalp (SC1-SC5), late opening-range breakout, read on 1-minute candles:
  SC1 Opening range: the high and low of the first `scalp_range` minutes (09:15-09:29 by default).
  SC2 Late breakout: from `scalp_start` minutes after the open (10:15), the first candle that closes above
      the range high is a BUY scalp, the first below the range low a SELL. Each side trades at most once a
      day; a break before the start uses that side up.
  SC3 Bracket: target `scalp_tp` points and stop `scalp_sl` points from the fill (LIMIT + SL-M, OCO).
  SC4 A scalp still open at the square-off is closed then; no scalp entries after the entry cutoff.
  SC5 Guard against the other rules: "flat" takes no scalp while another trade is open, "same" only
      scalps the open trade's way, "none" ignores them. One scalp at a time.

Level break (B1-B5, T1-T5), on the rule candle (`timeframe`), on the same starting line and levels:
  B1  Touch: a candle's range reaches a level; that level is watched (a later touch moves the watch).
  B2  Break: the first candle after the touch that closes past the level's band. With `lb_body_cross` its
      body must cross the band line (it opened on the level's side of it); otherwise the watch drops.
  B3  Corridor: the candle right after the break must open AND close between the broken band and the next
      level's band. Anything else, or a doji, drops it.
  B4  Side: "color" = the corridor candle's colour; "fade" = back toward the broken level; "break" = the
      break's way. The signal is the corridor candle's close.
  T1  Target: "level" the grid level on that side of the corridor, "edge" that level's near band line,
      "points" `lb_target_pts` from the fill.
  T2  Time exit (`lb_after` candles, 0 = off): from that candle after the entry on, the first close behind
      the entry price exits at market.
  T3  Stop (`lb_stop` points from the fill, 0 = none).
  T4  Range stop (`lb_range_stop`): a close back inside the band the trade moved away from exits at market.
"""
from __future__ import annotations

import math


class Scalp:
    def __init__(self, r):
        self.r = r
        self.top: float | None = None
        self.bottom: float | None = None
        self.used = {"BUY": False, "SELL": False}

    def on_minute(self, minute: int, o: float, h: float, l: float, c: float, open_min: int) -> dict | None:
        """minute = the candle's start minute of the day. Returns a signal (without gates) or None."""
        r = self.r
        if minute < open_min + r.scalp_range:                     # SC1: building the range
            self.top = h if self.top is None else max(self.top, h)
            self.bottom = l if self.bottom is None else min(self.bottom, l)
            return None
        if self.top is None:
            return None
        side = "BUY" if c > self.top else "SELL" if c < self.bottom else None
        if side is None or self.used[side]:
            return None
        self.used[side] = True                                    # SC2: first break of each side only
        if minute < open_min + r.scalp_start:
            return None
        up = side == "BUY"
        lvl = self.top if up else self.bottom
        return {"side": side, "rule": "SC", "level": round(lvl, 2), "close": c,
                "target": round(c + r.scalp_tp if up else c - r.scalp_tp, 2),
                "stop": round(c - r.scalp_sl if up else c + r.scalp_sl, 2), "hard_stop": None, "k": None,
                "why": f"first close {'above' if up else 'below'} the {r.scalp_range}-min opening range "
                       f"{self.bottom:,.2f}–{self.top:,.2f} after {r.scalp_start} min"}


class LevelBreak:
    def __init__(self, r, start: float):
        self.r, self.start = r, start
        self.watched: float | None = None
        self.broken: tuple[float, bool] | None = None   # (level, up) waiting for the corridor candle

    def on_candle(self, o: float, h: float, l: float, c: float) -> dict | None:
        r, g, b = self.r, self.r.step, self.r.band
        sig = None
        if self.broken is not None:                               # B3/B4: this is the corridor candle
            lv, up = self.broken
            self.broken = None
            lower, upper = (lv + b, lv + g - b) if up else (lv - g + b, lv - b)
            if lower <= o <= upper and lower <= c <= upper and c != o:
                if r.lb_direction == "fade":
                    buy = not up
                elif r.lb_direction == "break":
                    buy = up
                else:
                    buy = c > o
                lv_lo, lv_hi = (lv, lv + g) if up else (lv - g, lv)
                if r.lb_target == "edge":
                    tgt = lv_hi - b if buy else lv_lo + b
                elif r.lb_target == "points":
                    tgt = c + r.lb_target_pts if buy else c - r.lb_target_pts
                else:
                    tgt = lv_hi if buy else lv_lo
                d = 1 if buy else -1
                stop = c - d * r.lb_stop if r.lb_stop else None
                sig = {"side": "BUY" if buy else "SELL", "rule": "LB", "level": round(lv, 2), "close": c,
                       "target": round(tgt, 2), "stop": None if stop is None else round(stop, 2), "hard_stop": None,
                       "k": None, "range_line": round(lower if buy else upper, 2),
                       "why": f"broke {lv:,.2f} {'up' if up else 'down'}, next candle held the corridor "
                              f"{lower:,.2f}–{upper:,.2f} ({'with' if buy == up else 'against'} the break)"}
        if self.watched is not None:                              # B2: did this candle break the watch?
            lv = self.watched
            up = c >= lv + b
            if up or c <= lv - b:
                crossed = (o < lv + b) if up else (o > lv - b)
                if crossed or not r.lb_body_cross:
                    self.broken = (lv, up)
                self.watched = None
                return sig
        k_lo, k_hi = math.ceil((l - self.start) / g), math.floor((h - self.start) / g)   # B1: touch
        if k_lo <= k_hi:
            k = min(range(k_lo, k_hi + 1), key=lambda k: abs(self.start + k * g - c))
            self.watched = self.start + k * g
        return sig
