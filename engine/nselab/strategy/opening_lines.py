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
                   "Adopted 5 Dec 2026: at most 2 trades a day, close at most 20 pts past the level, target = next level, stop = the opposite level as an SL-M, "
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
        Param("cross", "open", "Must cross the level via", options=["open", "open_or_move", "move", "prev_close", "line", "wick"]),
        Param("entry_from", "09:17", "First entry from (opening watch)"),
        Param("entry_min", 0.0, "E8: close at least this far past the level (0 = band)", 0, 100, 1),
        Param("entry_max", 20.0, "E2: close at most this far past the level (0 = no cap)", 0, 100, 1),
        Param("trend", False, "E7: with the day (above/below the 09:15 open)"),
        Param("fvg", False, "E5: needs a fair value gap the trade's way"),
        Param("fail_wait", False, "E6: wait after a stopped trade"),
        Param("rearm", False, "E11: a level that paid waits for a retest"),
        Param("confirm", "off", "E10: next candle decides", options=["off", "same", "follow"]),
        Param("min_reward", 0.0, "Min points to the take profit", 0, 50, 1),
        Param("exit_wait", False, "No entry on the candle that closed a trade"),
        Param("sr_zones", False, "Resistance / support zones (R1-R5)"),
        Param("sr_block", True, "R3: skip E1 through a 2-touch zone"),
        Param("sr_bet", True, "R4: bet the 3rd push"),
        Param("entry_scalp", False, "Scalp: late opening-range breakout (SC1-SC5)"),
        Param("scalp_range", 15, "Scalp range minutes", 5, 60, 1),
        Param("scalp_start", 60, "Scalp from minutes after the open", 0, 240, 5),
        Param("scalp_tp", 15.0, "Scalp target points", 1, 100, 1),
        Param("scalp_sl", 15.0, "Scalp stop points", 1, 100, 1),
        Param("scalp_guard", "flat", "Scalp while another trade is open", options=["flat", "same", "none"]),
        Param("entry_lb", False, "Level break (B1-B5)"),
        Param("lb_direction", "color", "Level break side", options=["color", "fade", "break"]),
        Param("lb_target", "level", "Level break target", options=["level", "edge", "points"]),
        Param("lb_target_pts", 20.0, "Level break target points", 1, 100, 1),
        Param("lb_after", 5, "Level break time exit (candles, 0 = off)", 0, 60, 1),
        Param("lb_stop", 0.0, "Level break stop points (0 = none)", 0, 100, 1),
        Param("lb_range_stop", False, "Level break: out on a close back inside the band"),
        Param("timeframe", 1, "Candle minutes the rule reads", 1, 60, 1),
        Param("direction", "both", "Direction", options=["both", "long", "short"]),
        Param("target", "next_level", "Target", options=["next_level", "none"]),
        Param("target_fill", "touch", "Target counts when", options=["touch", "close", "band"]),
        Param("stop", "opposite_level", "Stop", options=["signal_candle", "signal_close", "level", "opposite_level", "level_band", "points"]),
        Param("stop_on", "touch", "Stop counts when", options=["touch", "close"]),
        Param("stop_offset", 10.0, "Signal-close stop: points past the close", 0, 100, 1),
        Param("stop_max", 0.0, "Max loss: no stop further than this from the entry (0 = no cap)", 0, 200, 1),
        Param("target_gap", 0.0, "Take profit this many points before the target", 0, 25, 0.5),
        Param("near_target", True, "Skip when the close is already inside the target level's band"),
        Param("stop_pts", 15.0, "Stop points from entry (stop = points)", 1, 200, 1),
        Param("wait_candles", 0, "Wait candles before the stop counts (stop = points)", 0, 30, 1),
        Param("check", "past_stop", "At the check, exit if the close is", options=["past_stop", "not_in_profit"]),
        Param("hard_stop", "opposite_level", "Safety stop while waiting", options=["opposite_level", "none"]),
        Param("next_close_exit", True, "Exit if the next candle closes worse than the signal close"),
        Param("stop_order", "SL-M", "Stop order type", options=["SL-M", "SL"]),
        Param("fill", "next_open", "Entry fill", options=["next_open", "signal_close"]),
        Param("max_trades", 2, "Max trades a day (0 = no limit)", 0, 50, 1),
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
