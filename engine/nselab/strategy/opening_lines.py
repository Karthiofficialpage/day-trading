"""Our own strategy as a Lab backtest: opening lines + E1 entry + level exits.
The rules live in nselab/opening_lines.py; the backtester drives its Trader minute by minute."""
import pandas as pd

from ..opening_lines import Rules
from .base import Param, Strategy


class OpeningLines(Strategy):
    key = "opening_lines"
    name = "Opening lines (E1 + value area)"
    description = ("Starting line from the 09:15/09:16 candles, a level every 50 points with a ±15 noise band. "
                   "E1: enter on a candle that crosses a level and closes 15+ points past it (green up, red down). "
                   "Target = next level (take profit 2 pts before it), stop = the signal candle's low (buy) / high (sell) as an SL-M, "
                   "placed as LIMIT + SL-M after the entry fills at the next open.")
    default_timeframe = "1m"
    params_spec = [
        Param("entry_e1", True, "E1: 15-point close past a level"),
        Param("entry_va", False, "Value area rules (V1-V4)"),
        Param("va_reject", True, "V1/V2: rejection wick at VAL/VAH"),
        Param("va_accept", False, "V3: acceptance, trade from the flipped edge"),
        Param("va_failed", True, "V4: failed breakout back into value"),
        Param("va_profile", "prev_day", "Profile", options=["prev_day", "developing"]),
        Param("va_target", "poc", "Value-area target", options=["poc", "level"]),
        Param("va_timeframe", 5, "Value-area candle minutes", 1, 60, 1),
        Param("va_hold", 2, "Closes outside value for acceptance", 1, 10, 1),
        Param("va_stop_buffer", 2.0, "Stop points past the wick", 0, 50, 0.5),
        Param("va_bucket", 5.0, "Profile row size (points)", 1, 50, 1),
        Param("step", 50.0, "Points between levels", 5, 500, 5),
        Param("band", 15.0, "Noise band (± points)", 0, 200, 1),
        Param("cross", "open", "Must cross the level via", options=["open", "open_or_move", "move", "prev_close", "wick"]),
        Param("timeframe", 1, "Candle minutes the rule reads", 1, 60, 1),
        Param("direction", "both", "Direction", options=["both", "long", "short"]),
        Param("target", "next_level", "Target", options=["next_level", "none"]),
        Param("target_fill", "touch", "Target counts when", options=["touch", "close"]),
        Param("stop", "signal_candle", "Stop", options=["signal_candle", "signal_close", "opposite_level", "level_band", "points"]),
        Param("stop_on", "touch", "Stop counts when", options=["touch", "close"]),
        Param("stop_offset", 10.0, "Signal-close stop: points past the close", 0, 100, 1),
        Param("stop_max", 0.0, "Trigger-candle stop: at most this far from the entry (0 = no cap)", 0, 200, 1),
        Param("target_gap", 2.0, "Take profit this many points before the target", 0, 25, 0.5),
        Param("near_target", True, "Skip when the close is already inside the target level's band"),
        Param("stop_pts", 15.0, "Stop points from entry (stop = points)", 1, 200, 1),
        Param("wait_candles", 0, "Wait candles before the stop counts (stop = points)", 0, 30, 1),
        Param("check", "past_stop", "At the check, exit if the close is", options=["past_stop", "not_in_profit"]),
        Param("hard_stop", "opposite_level", "Safety stop while waiting", options=["opposite_level", "none"]),
        Param("next_close_exit", True, "Exit if the next candle closes worse than the signal close"),
        Param("stop_order", "SL-M", "Stop order type", options=["SL-M", "SL"]),
        Param("fill", "next_open", "Entry fill", options=["next_open", "signal_close"]),
        Param("max_trades", 0, "Max trades a day (0 = no limit)", 0, 50, 1),
        Param("no_room", True, "Skip when close is already past the target"),
        Param("parallel", True, "Parallel trades: a new signal may open another trade"),
        Param("max_open", 2, "Parallel trades open at once (0 = no limit)", 0, 10, 1),
        Param("on_opposite", "ignore", "Opposite signal while in a trade (parallel off)", options=["ignore", "exit", "reverse"]),
        Param("entry_until", "15:00", "No new entries after"),
    ]

    @classmethod
    def all_params(cls):
        return list(cls.params_spec)

    def rules(self) -> Rules:
        return Rules.from_dict(self.params)

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:  # not used: the Trader decides bar by bar
        return pd.DataFrame({"signal": 0, "stop_price": None}, index=df.index)
