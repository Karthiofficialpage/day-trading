import pandas as pd

from ..indicators import ema, vwap
from .base import Param, Strategy


class VwapPullback(Strategy):
    key = "vwap_pullback"
    name = "VWAP Pullback"
    description = ("Trades with the trend (fast EMA vs slow EMA, price vs VWAP). Long when price dips to "
                   "VWAP in an uptrend and the bar closes back above it; short is the mirror. Signal stop = bar extreme.")
    default_timeframe = "5m"
    params_spec = [
        Param("ema_fast", 9, "Fast EMA", 2, 100, 1),
        Param("ema_slow", 21, "Slow EMA", 5, 300, 1),
    ]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        vw = vwap(df)
        f, s = ema(df["close"], self.p("ema_fast")), ema(df["close"], self.p("ema_slow"))
        up = (f > s) & (df["close"] > vw)
        dn = (f < s) & (df["close"] < vw)
        long_ = up & (df["low"] <= vw) & (df["close"] > df["open"])
        short = dn & (df["high"] >= vw) & (df["close"] < df["open"])
        sig = long_.astype(int) - short.astype(int)
        stop = df["low"].where(sig > 0, df["high"]).where(sig != 0)
        return pd.DataFrame({"signal": sig, "stop_price": stop, "vwap": vw, "ema_fast": f, "ema_slow": s},
                            index=df.index)

    def plots(self):
        return ["vwap", "ema_fast", "ema_slow"]
