"""Our own strategy as a Lab backtest: opening lines + E1 entry + level exits.
The rules live in nselab/opening_lines.py; the backtester drives its Trader minute by minute.

Every field of opening_lines.Rules that a backtest can change is listed here, grouped as the Lab shows it
(lots / size / product come from the Lab's sizing card and `bar` from its data choice)."""
from functools import partial

import pandas as pd

from ..opening_lines import Rules
from .base import Param, Strategy

G_SETUP = "Levels & timing"
G_E1 = "E1 entry"
G_FT = "E1 filters (Finance Trends)"
G_OB = "Order block filter"
G_VA = "Value area (V1–V4)"
G_SR = "Resistance / support zones (R1–R5)"
G_SC = "Scalp (SC1–SC5)"
G_LB = "Level break (B1–B5, T1–T5)"
G_TGT = "Target"
G_STOP = "Stop loss"
G_TRAIL = "Trailing stop"
G_ORD = "Trades & orders"

def g(group):
    return partial(Param, group=group)


setup, e1, ft, ob, va, sr, sc, lb, tgt, stop, trail, orders = (
    g(x) for x in (G_SETUP, G_E1, G_FT, G_OB, G_VA, G_SR, G_SC, G_LB, G_TGT, G_STOP, G_TRAIL, G_ORD))


class OpeningLines(Strategy):
    key = "opening_lines"
    name = "Opening lines (E1 + value area)"
    description = ("Starting line from the 09:15/09:16 candles, a level every 50 points with a ±15 noise band. "
                   "E1: enter on a candle that crosses a level and closes 15+ points past it (green up, red down). "
                   "Adopted 5 Dec 2026: at most 2 trades a day, close at most 20 pts past the level, target = next level, stop = the opposite level as an SL-M, "
                   "placed as LIMIT + SL-M after the entry fills at the next open. Every rule below can be switched for a backtest.")
    default_timeframe = "1m"
    params_spec = [
        # levels & timing
        setup("step", 50.0, "Points between levels", 5, 500, 5),
        setup("band", 15.0, "Noise band (± points)", 0, 200, 1),
        setup("timeframe", 1, "Candle minutes the rules read", 1, 60, 1),
        setup("direction", "both", "Direction", options=["both", "long", "short"],
              labels={"both": "Buys and sells", "long": "Buys only", "short": "Sells only"}),
        setup("entry_from", "09:17", "First entry from (HH:MM)"),
        setup("entry_until", "15:00", "No new entries after (HH:MM)"),
        setup("windows", "", "Entry windows (e.g. 09:30-11:30,12:30-14:30; empty = off)"),
        setup("squareoff", "15:20", "MIS square-off (HH:MM)"),
        # E1
        e1("entry_e1", True, "E1: 15-point close past a level"),
        e1("cross", "open", "Must cross the level via", options=["open", "open_or_move", "move", "prev_close", "line", "wick"],
           labels={"open": "Candle body (opened on the other side) · v1", "open_or_move": "Body, or a real move · v2",
                   "move": "A real move only", "prev_close": "Previous close on the other side",
                   "line": "Close crosses the band line (FT)", "wick": "Wick crosses"}),
        e1("body_min", 0.0, "Signal candle body at least this share of its range (0.55 = 55%, 0 = off)", 0, 1, 0.05),
        e1("swing_cross", 0, "Swing crossed the level within (minutes before the signal, 0 = off)", 0, 120, 5),
        e1("entry_min", 0.0, "E8: close at least this far past the level (0 = band)", 0, 100, 1),
        e1("entry_max", 20.0, "E2: close at most this far past the level (0 = no cap)", 0, 100, 1),
        e1("near_target", True, "G6: skip when the close is already inside the target level's band"),
        e1("no_room", True, "Skip when the close is already past the target or stop"),
        e1("min_reward", 0.0, "Min points to the take profit (0 = off)", 0, 50, 1),
        # Finance Trends filters
        ft("trend", False, "E7: with the day (above / below the 09:15 open)"),
        ft("fvg", False, "E5: needs a fair value gap the trade's way"),
        ft("fvg_gap", 3.0, "E5: smallest gap that counts (points)", 0, 50, 0.5),
        ft("fail_wait", False, "E6: wait after a stopped trade"),
        ft("rearm", False, "E11: a level that paid waits for a retest"),
        ft("confirm", "off", "E10: next candle decides", options=["off", "same", "follow"],
           labels={"off": "Off", "same": "Next candle must agree", "follow": "Go the next candle's way"}),
        ft("exit_wait", False, "E3: no entry on the candle that closed a trade"),
        # order blocks
        ob("ob_filter", False, "Only enter at an order block",
           hint="Buys need a live bullish order block that price reached just before the signal; sells a bearish one. Applies to every entry rule."),
        ob("bos_filter", False, "Only enter after a break of structure the trade's way",
           hint="A sell needs a close below the last swing low (a buy: above the last swing high) shortly before the signal, as the chart's BOS / CHoCH marks."),
        ob("bos_timeframe", 1, "Break of structure candle minutes", 1, 60, 1),
        ob("bos_window", 15, "Break at most this long before the signal (minutes)", 1, 120, 1),
        ob("bos_kind", "any", "Which breaks count", options=["any", "bos"],
           labels={"any": "BOS or CHoCH", "bos": "BOS only (with the trend)"}),
        ob("confluence", "all", "With E5 FVG on too", options=["all", "any"],
           labels={"all": "Needs the FVG and the order block", "any": "An FVG or an order block is enough"}),
        ob("ob_timeframe", 5, "Order block candle minutes", 1, 60, 1),
        ob("ob_window", 15, "Price must reach the block within (minutes)", 1, 120, 1),
        ob("ob_max_age", 75, "Ignore blocks older than (candles)", 1, 1000, 1),
        # value area
        va("entry_va", False, "Value area rules (V1–V4)"),
        va("va_reject", True, "V1/V2: rejection wick at VAL / VAH"),
        va("va_accept", False, "V3: acceptance, trade from the flipped edge"),
        va("va_failed", True, "V4: failed breakout back into value"),
        va("va_profile", "prev_day", "Profile", options=["prev_day", "developing"],
           labels={"prev_day": "Yesterday's profile", "developing": "Today's so far (from 10:15)"}),
        va("va_target", "poc", "Value-area target", options=["poc", "level"],
           labels={"poc": "POC (V4: other side of value)", "level": "Next 50-point level"}),
        va("va_timeframe", 5, "Value-area candle minutes", 1, 60, 1),
        va("va_hold", 2, "V3: closes outside value for acceptance", 1, 10, 1),
        va("va_stop_buffer", 2.0, "Stop points past the wick", 0, 50, 0.5),
        va("va_bucket", 5.0, "Profile row size (points)", 1, 50, 1),
        va("va_pct", 70.0, "Value area % of the profile", 50, 95, 1),
        # zones
        sr("sr_zones", False, "Resistance / support zones (R1–R5)"),
        sr("sr_block", True, "R3: skip E1 through a 2-touch zone"),
        sr("sr_bet", True, "R4: bet the 3rd push"),
        # scalp
        sc("entry_scalp", False, "Scalp: late opening-range breakout"),
        sc("scalp_range", 15, "Opening range (minutes)", 5, 60, 1),
        sc("scalp_start", 60, "Trade from (minutes after the open)", 0, 240, 5),
        sc("scalp_tp", 15.0, "Target points", 1, 100, 1),
        sc("scalp_sl", 15.0, "Stop points", 1, 100, 1),
        sc("scalp_guard", "flat", "While another trade is open", options=["flat", "same", "none"],
           labels={"flat": "Only when flat", "same": "Same direction only", "none": "Any time"}),
        # level break
        lb("entry_lb", False, "Level break"),
        lb("lb_direction", "color", "Side", options=["color", "fade", "break"],
           labels={"color": "The candle's colour", "fade": "Fade the break", "break": "With the break"}),
        lb("lb_body_cross", True, "B2: the body must cross the level"),
        lb("lb_target", "level", "Target", options=["level", "edge", "points"],
           labels={"level": "Next level", "edge": "Band edge", "points": "Fixed points"}),
        lb("lb_target_pts", 20.0, "Target points (target = points)", 1, 100, 1),
        lb("lb_after", 5, "T2: time exit after (candles, 0 = off)", 0, 60, 1),
        lb("lb_stop", 0.0, "T3: stop points (0 = none)", 0, 100, 1),
        lb("lb_range_stop", False, "T4: out on a close back inside the band"),
        # target
        tgt("target", "next_level", "Target", options=["next_level", "none"],
            labels={"next_level": "The next level", "none": "No target (stop / square-off only)"}),
        tgt("target_fill", "touch", "Target counts when", options=["touch", "close", "band"],
            labels={"touch": "A wick touches it (LIMIT)", "close": "A candle closes at / past it", "band": "A close inside its band (FT X10)"}),
        tgt("target_gap", 0.0, "Take profit this many points before the target", 0, 25, 0.5),
        # stop
        stop("stop", "opposite_level", "Stop", options=["opposite_level", "signal_candle", "signal_close", "level", "level_band", "points"],
             labels={"opposite_level": "The opposite level (X2)", "signal_candle": "Deciding candle's low / high (X9)",
                     "signal_close": "Signal close ± offset (X10)", "level": "The crossed level",
                     "level_band": "The crossed level's band edge", "points": "Fixed points from the entry (X6)"}),
        stop("stop_on", "touch", "Stop counts when", options=["touch", "close"],
             labels={"touch": "Price touches it (SL-M)", "close": "A candle closes past it"}),
        stop("stop_offset", 10.0, "Signal-close stop: points past the close", 0, 100, 1),
        stop("stop_max", 0.0, "Max loss: no stop further than this from the entry (0 = no cap)", 0, 200, 1),
        stop("stop_pts", 15.0, "Stop points from the entry (stop = points)", 1, 200, 1),
        stop("wait_candles", 0, "Wait candles before the stop counts (stop = points)", 0, 30, 1),
        stop("check", "past_stop", "At the check, exit if the close is", options=["past_stop", "not_in_profit"],
             labels={"past_stop": "Past the stop", "not_in_profit": "Not in profit"}),
        stop("hard_stop", "opposite_level", "Safety stop while waiting", options=["opposite_level", "none"],
             labels={"opposite_level": "The opposite level", "none": "None"}),
        stop("next_close_exit", True, "X8: exit if the next candle closes worse than the signal close"),
        stop("stop_order", "SL-M", "Stop order type", options=["SL-M", "SL"],
             labels={"SL-M": "SL-M (market)", "SL": "SL (limit)"}),
        stop("sl_buffer", 5.0, "SL limit price this far past the trigger", 0, 50, 0.5),
        # trailing
        trail("trail", "off", "Trailing stop", options=["off", "risk", "points", "ladder"],
              labels={"off": "Off", "risk": "Same distance as the starting stop", "points": "Fixed points",
                      "ladder": "Ladder: at the take profit, stop moves up to it, aim one level on"},
              hint="After each candle the stop follows the best price since the entry (buys: up, sells: down), never back. Set Target to 'No target' to let winners run."),
        trail("trail_pts", 20.0, "Trailing distance (points)", 1, 200, 1),
        # trades & orders
        orders("fill", "next_open", "Entry fill", options=["next_open", "signal_close"],
               labels={"next_open": "Next candle's open (MARKET)", "signal_close": "Signal close (ideal)"}),
        orders("max_trades", 2, "Max trades a day (0 = no limit)", 0, 50, 1),
        orders("parallel", True, "Parallel trades: a new signal may open another trade"),
        orders("max_open", 2, "Parallel trades open at once (0 = no limit)", 0, 10, 1),
        orders("on_opposite", "ignore", "Opposite signal while in a trade (parallel off)", options=["ignore", "exit", "reverse"],
               labels={"ignore": "Ignore it", "exit": "Exit the trade", "reverse": "Exit and reverse"}),
    ]

    @classmethod
    def all_params(cls):
        return list(cls.params_spec)

    def rules(self) -> Rules:
        return Rules.from_dict(self.params)

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:  # not used: the Trader decides bar by bar
        return pd.DataFrame({"signal": 0, "stop_price": None}, index=df.index)
