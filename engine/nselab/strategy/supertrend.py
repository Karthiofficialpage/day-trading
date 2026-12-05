import pandas as pd

from ..indicators import supertrend
from .base import Param, Strategy


class SupertrendFlip(Strategy):
    key = "supertrend"
    name = "Supertrend Flip"
    description = "Enters in the new direction whenever Supertrend flips. Signal stop = the Supertrend line."
    default_timeframe = "5m"
    params_spec = [
        Param("st_period", 10, "ATR period", 3, 50, 1),
        Param("st_mult", 3.0, "Multiplier", 0.5, 10, 0.25),
    ]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        line, trend = supertrend(df, self.p("st_period"), self.p("st_mult"))
        flip = trend != trend.shift()
        sig = ((trend == 1) & flip).astype(int) - ((trend == -1) & flip).astype(int)
        sig.iloc[0] = 0
        return pd.DataFrame({"signal": sig, "stop_price": line.where(sig != 0), "supertrend": line}, index=df.index)

    def plots(self):
        return ["supertrend"]
