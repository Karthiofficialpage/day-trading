"""E1 on 5-minute candles (Finance Trends E1) as a Lab backtest. The logic lives in nselab/e1_5m.py."""
import pandas as pd

from ..e1_5m import E1Rules
from .base import Param, Strategy

G = "E1 · 5-minute test"


class E1FiveMin(Strategy):
    key = "e1_5m"
    name = "E1 · 5-min candles (Finance Trends)"
    description = ("Starting line from the 09:15/09:16 one-minute candles (unchanged). On 5-minute candles: a green candle "
                   "whose close crosses a level's +15 line buys, a red one crossing the −15 line sells (FT E1, one trade at a time). "
                   "MARKET entry at the next 5-min open; target 20 pts or the next level, whichever is nearer, on a wick; "
                   "stop = the signal candle's low (buy) / high (sell). 1 ATM option lot; the report shows expected vs actual.")
    default_timeframe = "5m"
    params_spec = [
        Param("data", "both", "5-minute data", options=["both", "csv_10y", "tradingview", "resampled"], group=G,
              labels={"both": "5-min CSV 2015–2021 + TradingView 2026", "csv_10y": "5-min CSV only (2015–2021)",
                      "tradingview": "TradingView 5-min only (2026)", "resampled": "1-min store resampled (2015–2026)"},
              hint="Only days that also have the 09:15/09:16 one-minute candles are traded."),
        Param("target_pts", 20.0, "Target points", 1, 200, 1, group=G),
        Param("target_mode", "nearer", "Target", options=["nearer", "points", "level"], group=G,
              labels={"nearer": "20 pts or the next level, whichever comes first", "points": "Points only", "level": "Next level only"}),
        Param("direction", "both", "Direction", options=["both", "long", "short"], group=G,
              labels={"both": "Buys and sells", "long": "Buys (CE) only", "short": "Sells (PE) only"}),
        Param("step", 50.0, "Points between levels", 5, 500, 5, group=G),
        Param("band", 15.0, "Trigger: close this far past the level", 0, 100, 1, group=G),
        Param("entry_until", "15:00", "No new entries from (HH:MM)", group=G),
        Param("max_trades", 0, "Max trades a day (0 = no limit)", 0, 50, 1, group=G),
    ]

    @classmethod
    def all_params(cls):
        return list(cls.params_spec)

    def e1_rules(self, lots: int = 1, slippage_pct: float = 0.01) -> E1Rules:
        p = self.params
        return E1Rules(data=p["data"], step=p["step"], band=p["band"], target_pts=p["target_pts"],
                       target_mode=p["target_mode"], direction=p["direction"], entry_until=p["entry_until"],
                       max_trades=p["max_trades"], lots=lots, slippage_pct=slippage_pct)

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:  # not used: e1_5m.backtest walks the days itself
        return pd.DataFrame({"signal": 0, "stop_price": None}, index=df.index)
