import pandas as pd

from ..indicators import rsi
from .base import Param, Strategy


class RsiReversion(Strategy):
    key = "rsi_reversion"
    name = "RSI Mean Reversion"
    description = "Long when RSI crosses back up through the oversold level, short when it crosses down through overbought."
    default_timeframe = "5m"
    params_spec = [
        Param("rsi_period", 14, "RSI period", 2, 50, 1),
        Param("oversold", 30.0, "Oversold", 5, 50, 1),
        Param("overbought", 70.0, "Overbought", 50, 95, 1),
    ]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        r = rsi(df["close"], self.p("rsi_period"))
        lo, hi = self.p("oversold"), self.p("overbought")
        sig = ((r > lo) & (r.shift() <= lo)).astype(int) - ((r < hi) & (r.shift() >= hi)).astype(int)
        stop = df["low"].rolling(3).min().where(sig > 0, df["high"].rolling(3).max()).where(sig != 0)
        return pd.DataFrame({"signal": sig, "stop_price": stop, "rsi": r}, index=df.index)
