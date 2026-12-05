import pandas as pd

from ..indicators import ema
from .base import Param, Strategy


class EmaCross(Strategy):
    key = "ema_cross"
    name = "EMA Crossover"
    description = "Long when the fast EMA crosses above the slow EMA, short on the cross below. Signal stop = swing low/high of the last N bars."
    default_timeframe = "5m"
    params_spec = [
        Param("ema_fast", 9, "Fast EMA", 2, 100, 1),
        Param("ema_slow", 21, "Slow EMA", 5, 300, 1),
        Param("swing_bars", 5, "Swing lookback (bars)", 2, 50, 1),
    ]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        f, s = ema(df["close"], self.p("ema_fast")), ema(df["close"], self.p("ema_slow"))
        above = f > s
        sig = (above & ~above.shift(fill_value=False)).astype(int) - (~above & above.shift(fill_value=False)).astype(int)
        n = self.p("swing_bars")
        stop = df["low"].rolling(n).min().where(sig > 0, df["high"].rolling(n).max()).where(sig != 0)
        return pd.DataFrame({"signal": sig, "stop_price": stop, "ema_fast": f, "ema_slow": s}, index=df.index)

    def plots(self):
        return ["ema_fast", "ema_slow"]
