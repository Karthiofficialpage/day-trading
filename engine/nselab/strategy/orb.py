import pandas as pd

from ..indicators import opening_range
from .base import Param, Strategy


class OpeningRangeBreakout(Strategy):
    key = "orb"
    name = "Opening Range Breakout"
    description = ("Marks the high/low of the first N minutes. Goes long when a bar closes above the range "
                   "high, short when it closes below the range low. Signal stop = other side of the range.")
    default_timeframe = "5m"
    params_spec = [
        Param("or_minutes", 15, "Opening range (minutes)", 5, 120, 5),
        Param("min_volume_ratio", 0.0, "Min volume vs 20-bar avg (0 = off)", 0, 5, 0.1),
        Param("max_range_pct", 1.5, "Skip day if range wider than (%)", 0.1, 10, 0.1),
    ]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        hi, lo, done = opening_range(df, self.p("or_minutes"))
        prev = df["close"].shift()
        same_day = df["ts"].dt.normalize() == df["ts"].shift().dt.normalize()
        long_ = (df["close"] > hi) & ((prev <= hi) | ~same_day)
        short = (df["close"] < lo) & ((prev >= lo) | ~same_day)
        ok = ((hi - lo) / df["close"] * 100) <= self.p("max_range_pct")
        if self.p("min_volume_ratio") > 0 and df["volume"].sum() > 0:
            ok &= df["volume"] >= df["volume"].rolling(20).mean() * self.p("min_volume_ratio")
        sig = (long_ & ok & done).astype(int) - (short & ok & done).astype(int)
        return pd.DataFrame({"signal": sig, "stop_price": hi.where(sig < 0, lo).where(sig != 0),
                             "or_high": hi, "or_low": lo}, index=df.index)

    def plots(self):
        return ["or_high", "or_low"]
