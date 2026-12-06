"""The rules adopted from the Finance Trends engine: zones, scalp, level break, filters, day-end square-off."""
import pandas as pd

from nselab import opening_lines as ol
from nselab.extra_rules import LevelBreak, Scalp
from nselab.sr_zones import ZoneTracker

from .test_backtest import _scale, day_bars


def test_zone_third_push_and_break():
    h, lo, c = [], [], []
    z = ZoneTracker(True, 1000.0, h, lo, c, step=50, band=15)
    # line = 1015. candles: 0,1 opening; 2 pushes to 1020, 3 rejects; 4 back below; 5 pushes 1018, 6 rejects; 7 3rd push
    bars = [(1000, 990, 995), (1001, 994, 1000), (1020, 1005, 1012), (1013, 1000, 1008), (1010, 1000, 1005),
            (1018, 1004, 1010), (1012, 1000, 1006), (1016, 1002, 1012)]
    third = None
    for i, (hh, ll, cc) in enumerate(bars):
        h.append(hh)
        lo.append(ll)
        c.append(cc)
        if i >= 1:
            third = z.step(i) or third
    assert third is not None and third.edge == 1020 and [o.n for o in third.occurrences] == [1, 2, 3]


def test_scalp_first_break_each_side_only_after_start():
    r = ol.Rules(scalp_range=15, scalp_start=60)
    s = Scalp(r)
    open_min = 555
    for m in range(15):
        s.on_minute(open_min + m, 100, 110, 90, 100, open_min)
    assert s.on_minute(open_min + 20, 100, 112, 100, 111, open_min) is None      # up break too early: used up
    sig = s.on_minute(open_min + 70, 95, 95, 85, 88, open_min)                     # first down break after 10:15
    assert sig and sig["side"] == "SELL" and sig["target"] == 73 and sig["stop"] == 103
    assert s.on_minute(open_min + 80, 100, 115, 100, 114, open_min) is None      # up side already used


def test_level_break_corridor_by_colour():
    r = ol.Rules(step=50, band=15, lb_direction="color", lb_target="level")
    lb = LevelBreak(r, 1000.0)
    assert lb.on_candle(995, 1002, 990, 998) is None          # touches 1000: watched
    assert lb.on_candle(1000, 1018, 999, 1017) is None        # body crosses 1015: break up
    sig = lb.on_candle(1017, 1025, 1016, 1022)                # inside 1015..1035, green -> buy to 1050
    assert sig and sig["side"] == "BUY" and sig["target"] == 1050 and sig["range_line"] == 1015


def test_line_cross_needs_the_previous_close_before_the_band_line():
    r = ol.Rules(cross="line", step=50, band=15)
    # level 1000: previous close 1010 (inside the band, below the 1015 line), close 1020 -> E1 up
    assert ol.entry_signal(1012, 1022, 1011, 1020, 1010, 1000, r)["level"] == 1000
    # previous close already above the line: no fresh cross
    assert ol.entry_signal(1016, 1022, 1015, 1020, 1016, 1000, r) is None


def test_every_new_option_runs_and_squares_off_at_day_end():
    day1 = _scale(day_bars("2026-07-06", [(0, 100), (40, 101), (120, 99.6), (240, 100.8), (374, 100.2)]))
    day2 = _scale(day_bars("2026-07-07", [(0, 100.5), (100, 99.5), (374, 100.4)]))
    df = pd.concat([day1[day1.ts.dt.hour * 60 + day1.ts.dt.minute < 15 * 60 + 15], day2], ignore_index=True)
    for extra in ({"sr_zones": True}, {"entry_scalp": True}, {"entry_lb": True, "lb_stop": 20}, {"confirm": "follow"},
                  {"trend": True, "fvg": True, "rearm": True, "fail_wait": True, "exit_wait": True, "entry_max": 25},
                  {"stop": "level", "stop_on": "close", "target_fill": "band", "stop_max": 20}):
        out = ol.simulate(df, "NIFTY", ol.Rules.from_dict(extra), contract="UNITS")
        for t in out["trades"]:      # nothing intraday runs into the next morning (day 1 ends at 15:14)
            assert t["entry_ts"][:10] == t["exit_ts"][:10], (extra, t)
