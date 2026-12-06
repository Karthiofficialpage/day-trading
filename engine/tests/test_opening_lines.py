import functools
import pandas as pd

from nselab import opening_lines as ol

# Most tests here were written for the rules before the 2026-12-05 tuning: no day limit, no entry cap,
# the deciding candle's stop and a take profit 2 points early. Keyword arguments still override these.
OLD = functools.partial(ol.Rules, max_trades=0, entry_max=0.0, stop="signal_candle", target_gap=2.0)


def _day(c1, c2, date="2026-03-02"):
    ts = pd.to_datetime([f"{date} 09:15", f"{date} 09:16", f"{date} 09:17"])
    rows = [c1, c2, (100, 101, 99, 100)]
    return pd.DataFrame({"ts": ts, "open": [r[0] for r in rows], "high": [r[1] for r in rows],
                         "low": [r[2] for r in rows], "close": [r[3] for r in rows]})


def test_second_green_uses_first_low():
    s = ol.setups(_day((100, 105, 95, 98), (98, 104, 97, 103)))[0]  # red -> green
    assert s["combo"] == "red_green" and s["start"] == 95 and s["source"] == "low"


def test_second_red_uses_first_high():
    s = ol.setups(_day((100, 105, 95, 103), (103, 104, 99, 100)))[0]  # green -> red
    assert s["combo"] == "green_red" and s["start"] == 105 and s["source"] == "high"


def test_doji_means_no_line():
    s = ol.setups(_day((100, 105, 95, 100), (100, 104, 99, 102)))[0]
    assert s["doji"] and s["start"] is None


def test_missing_second_candle():
    df = _day((100, 105, 95, 98), (98, 104, 97, 103)).iloc[:1]
    assert ol.setups(df) == []


def test_zone():
    assert ol.zone(1010, 1000) is None        # inside the starting line's band
    assert ol.zone(1020, 1000) == 0           # past the band, below the next level's band
    assert ol.zone(1040, 1000) is None        # inside +50's band
    assert ol.zone(1070, 1000) == 1
    assert ol.zone(980, 1000) == -1


def _bars(rows, date="2026-03-02"):
    """rows: (HH:MM, o, h, l, c)"""
    return pd.DataFrame({"ts": pd.to_datetime([f"{date} {r[0]}" for r in rows]), "open": [r[1] for r in rows],
                         "high": [r[2] for r in rows], "low": [r[3] for r in rows], "close": [r[4] for r in rows]})


# the older exits (opposite-level stop, take at the level, no near-target gate) that these tests were written for
R = OLD(stop="opposite_level", target_gap=0, near_target=False)


def test_e1_up_needs_green_close_15_past_a_crossed_level():
    s = ol.entry_signal(990, 1020, 985, 1016, None, 1000, R)          # green, opened below 1000, closed 1016
    assert s["side"] == "BUY" and s["level"] == 1000 and s["target"] == 1050 and s["stop"] == 950
    assert ol.entry_signal(990, 1020, 985, 1014, None, 1000, R) is None   # only 14 past the level
    assert ol.entry_signal(1002, 1020, 1001, 1018, None, 1000, OLD(cross="open_or_move"), prev_zone=0) is None
    assert ol.entry_signal(1002, 1020, 1001, 1018, None, 1000, OLD(stop="opposite_level", target_gap=0, near_target=False, cross="open")) is None  # body didn't cross
    s = ol.entry_signal(1002, 1020, 1001, 1018, None, 1000, OLD(cross="open_or_move"), prev_zone=-1)   # real move
    assert s["level"] == 1000 and s["via"] == "move" and "real move" in s["why"]
    assert ol.entry_signal(1016, 1020, 985, 990, None, 1000, R) is None    # red candle can't go long


def test_e1_down():
    s = ol.entry_signal(1060, 1062, 1030, 1034, None, 1000, R)         # red, crossed 1050, closed 16 below
    assert s["side"] == "SELL" and s["level"] == 1050 and s["target"] == 1000 and s["stop"] == 1100


def test_e1_cross_modes():
    r = OLD(stop="opposite_level", target_gap=0, near_target=False, cross="prev_close")
    assert ol.entry_signal(1002, 1020, 1001, 1018, 995, 1000, r)["level"] == 1000
    r = OLD(stop="opposite_level", target_gap=0, near_target=False, cross="wick")
    assert ol.entry_signal(1002, 1020, 998, 1018, None, 1000, r)["level"] == 1000


def _run(rows, rules=R):
    return ol.simulate(_bars(rows), "NIFTY", rules)


OPEN = [("09:15", 1010, 1012, 995, 1000), ("09:16", 1000, 1006, 999, 1005)]  # red -> green: start = 995


def test_trade_hits_target_at_next_level():
    res = _run(OPEN + [("09:17", 990, 1012, 989, 1011),   # crossed 995, closed 16 above -> BUY at next open
                       ("09:18", 1012, 1030, 1010, 1028),  # entry fills at 1012 (+slippage)
                       ("09:19", 1028, 1050, 1027, 1048)])  # target 1045 reached
    t = res["trades"][0]
    assert res["signals"][0]["status"] == "entered" and t["direction"] == "LONG"
    assert t["exit_reason"] == "OL target" and t["exit_price"] == 1045
    assert abs(t["entry_price"] - 1012.1) < 0.2


def test_stop_wins_when_one_candle_hits_both():
    res = _run(OPEN + [("09:17", 990, 1012, 989, 1011),
                       ("09:18", 1012, 1050, 940, 1000)])
    t = res["trades"][0]
    assert t["exit_reason"] == "OL stop"


def test_no_room_and_one_position():
    # close 1011 is entered; a second green signal while long is ignored
    res = _run(OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1020, 1010, 1015),
                       ("09:19", 1040, 1066, 1039, 1062)])
    assert [s["status"] for s in res["signals"]][:1] == ["entered"]
    r2 = OLD(stop="opposite_level", target_gap=0, near_target=False, cross="wick")
    s = ol.entry_signal(1040, 1066, 1039, 1062, None, 995, r2)          # crossed 1045 by wick, close 17 above
    assert s["target"] == 1095


def test_doji_day_never_trades():
    rows = [("09:15", 1000, 1012, 995, 1000), ("09:16", 1000, 1006, 999, 1005), ("09:17", 990, 1060, 989, 1050)]
    assert _run(rows)["signals"] == []


def test_signal_close_fill_mode():
    res = _run(OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1020, 1050, 1019, 1048)], OLD(stop="opposite_level", target_gap=0, near_target=False, fill="signal_close"))
    assert res["trades"][0]["entry_price"] == 1011


def test_small_capital_trades_units():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028), ("09:19", 1028, 1050, 1027, 1048)]
    fut = ol.simulate(_bars(rows), "NIFTY", R, capital=5_000)  # 1 lot needs 65 × 1011 × 12% ≈ ₹7,900
    assert fut["trades"] == [] and "not enough capital" in fut["signals"][0]["reason"]
    units = ol.simulate(_bars(rows), "NIFTY", OLD(stop="opposite_level", target_gap=0, near_target=False, size="max"), capital=10_000, contract="UNITS")
    t = units["trades"][0]
    # 20% MIS margin on ~1011 per unit, 98% of ₹10,000 usable -> 48 units
    assert t["qty"] == 48 and t["exit_reason"] == "OL target"


def test_prediction_grading():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028), ("09:19", 1028, 1050, 1027, 1048)]
    s = _run(rows)["signals"][0]
    assert s["outcome"] == "right" and s["outcome_points"] == 34 and s["minutes"] == 2   # 1045 - 1011
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1013, 940, 950)]
    s = _run(rows)["signals"][0]
    assert s["outcome"] == "wrong" and s["outcome_points"] == -66 and s["mae"] == 71       # 1011 - 945
    live = ol.simulate(_bars(OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1020, 1005, 1015)]), "NIFTY", R, live=True)
    assert live["signals"][0]["outcome"] == "pending" and live["predictions"]["all"]["pending"] == 1


WAIT = OLD(stop="points", stop_pts=15, wait_candles=5, next_close_exit=False)


def test_wait_ignores_early_dip_then_hits_target():
    # entry ~1012; a dip to 990 (past the 15-pt stop) inside the 5-candle wait is ignored
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1015, 990, 1000), ("09:19", 1000, 1010, 995, 1005),
                   ("09:20", 1005, 1020, 1004, 1018), ("09:21", 1018, 1025, 1015, 1022), ("09:22", 1022, 1030, 1020, 1028),
                   ("09:23", 1028, 1050, 1027, 1048)]
    res = _run(rows, WAIT)
    assert res["trades"][0]["exit_reason"] == "OL target"
    assert res["signals"][0]["outcome"] == "right"
    # the plain 15-point stop without a wait would have been stopped in the dip
    assert _run(rows, OLD(stop="points", stop_pts=15))["trades"][0]["exit_reason"] == "OL stop"


def test_wait_check_exits_when_5th_close_is_past_the_stop():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1015, 990, 1000), ("09:19", 1000, 1002, 985, 990),
                   ("09:20", 990, 995, 980, 985), ("09:21", 985, 990, 975, 980), ("09:22", 980, 985, 970, 975),
                   ("09:23", 975, 980, 970, 972)]
    res = _run(rows, WAIT)
    t = res["trades"][0]
    assert t["exit_reason"] == "OL check"
    assert res["signals"][0]["outcome"] == "wrong"


def test_target_on_close_needs_a_close():
    # 09:18's wick reaches 1045 but closes below it: still in; 09:19 closes past it -> market exit at 09:20's open
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1050, 1010, 1030), ("09:19", 1030, 1052, 1028, 1047),
                   ("09:20", 1046, 1049, 1040, 1045)]
    res = _run(rows, OLD(stop="opposite_level", target_gap=0, near_target=False, target_fill="close"))
    t = res["trades"][0]
    assert t["exit_reason"] == "OL target" and t["exit_ts"].endswith("09:20:00")
    assert res["signals"][0]["outcome"] == "right" and res["signals"][0]["resolved_at"].endswith("09:19:00")


# ---------- next-candle exit (X8) ----------
SIG = OPEN + [("09:17", 990, 1012, 989, 1011)]   # BUY signal, signal close 1011, entry at 09:18's open


def test_next_candle_closing_below_the_signal_close_exits():
    res = _run(SIG + [("09:18", 1012, 1014, 1000, 1005),   # first candle after the entry closes 1005 < 1011
                      ("09:19", 1004, 1006, 1001, 1003)])  # market exit at this open
    t = res["trades"][0]
    assert t["exit_reason"] == "OL next close" and t["exit_price"] < 1005
    assert res["signals"][0]["outcome"] == "wrong"
    off = _run(SIG + [("09:18", 1012, 1014, 1000, 1005), ("09:19", 1004, 1006, 1001, 1003)],
               OLD(stop="opposite_level", target_gap=0, near_target=False, next_close_exit=False))
    assert off["trades"][0]["exit_reason"] == "open"      # without the rule the trade stays on


def test_next_candle_reads_the_trade_candle_size():
    flat = [(f"09:{m}", 1000, 1001, 999, 1000) for m in (17, 18, 19)]
    sig5 = [("09:20", 990, 1000, 989, 995), ("09:21", 995, 1000, 994, 999), ("09:22", 999, 1005, 998, 1004),
            ("09:23", 1004, 1008, 1003, 1007), ("09:24", 1007, 1012, 1006, 1011)]          # 5m: 990 -> 1011
    nxt = [("09:25", 1012, 1013, 1002, 1003), ("09:26", 1003, 1012, 1002, 1010),             # 1m dip: no exit yet
           ("09:27", 1010, 1012, 1006, 1008), ("09:28", 1008, 1010, 1006, 1007), ("09:29", 1007, 1009, 1006, 1008),
           ("09:30", 1008, 1009, 1004, 1005)]                                                  # 5m closes 1008 < 1011
    res = _run(OPEN + flat + sig5 + nxt, OLD(stop="opposite_level", target_gap=0, near_target=False, timeframe=5))
    t = res["trades"][0]
    assert t["exit_reason"] == "OL next close" and t["exit_ts"].endswith("09:30:00")


def test_adopted_defaults_2026_12_05():
    r = ol.Rules()      # best combo of the 2026 options search
    assert (r.max_trades, r.entry_max, r.stop, r.target_gap) == (2, 20.0, "opposite_level", 0.0)
    assert OLD().max_trades == 0


# ---------- options contract ----------
def test_options_buy_atm_ce_with_premium_times_qty():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028), ("09:19", 1028, 1050, 1027, 1048)]
    poor = ol.simulate(_bars(rows), "NIFTY", R, capital=6_000, contract="OPT")   # 1 lot = 100 × 65 = ₹6,500
    assert poor["trades"] == [] and "₹6,500" in poor["signals"][0]["reason"]
    res = ol.simulate(_bars(rows), "NIFTY", R, capital=10_000, contract="OPT")
    t = res["trades"][0]
    assert t["qty"] == 65 and t["option"] == "NIFTY 1000 CE" and t["premium_in"] == 100
    pts = 1045 - t["entry_price"]
    assert abs(t["premium_out"] - (100 + 0.5 * pts)) < 0.06
    assert abs(t["gross"] - 0.5 * pts * 65) < 0.5            # ₹32.5 a point for 1 lot at delta 0.5
    assert 40 < t["charges"] < 70                              # ₹20 brokerage a side + premium-based taxes


def test_options_short_signal_buys_a_pe():
    from nselab.broker.sim import SimBroker
    b = SimBroker(10_000, contract="OPT")
    b.mark("NIFTY", 25730)
    o = b.place_order("NIFTY", "SELL", 65)
    b.process_bar("NIFTY", pd.Timestamp("2026-03-02 09:20"), 25730, 25735, 25700, 25710)
    assert o.status == "COMPLETE" and o.meta["option"] == "NIFTY 25750 PE" and o.meta["option_side"] == "BUY"
    pos = b.positions_view()[0]
    assert pos["premium_avg"] == 100 and pos["premium_ltp"] > 100   # index fell: the PE gained
    assert b.funds()["used_margin"] == 6500


# ---------- user's rules, 2026-12-05: trigger-candle stop, take 2 pts early, near-target skip ----------
NEW = OLD(stop="signal_candle", stop_max=25, next_close_exit=False)


def test_stop_is_the_trigger_candle_low_capped_at_25():
    s = ol.entry_signal(995, 1020, 994, 1016, None, 1000, OLD(stop="signal_candle", stop_max=25))                 # low 994, 22 from the close
    assert s["stop"] == 994 and s["take"] == 1048 and "closed 16.0 pts above" in s["why"]
    s = ol.entry_signal(960, 1020, 958, 1016, None, 1000, OLD(stop="signal_candle", stop_max=25))                # low 958 is 58 away
    assert s["candle_stop"] == 958 and s["stop"] == 991                             # capped 25 from the close
    s = ol.entry_signal(1060, 1062, 1030, 1034, None, 1000, OLD(stop="signal_candle", stop_max=25))              # short: the candle high
    assert s["stop"] == 1059 and s["take"] == 1002                                  # 1062 capped to 1034 + 25


def test_take_profit_two_points_before_target_on_a_wick():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028), ("09:19", 1028, 1044, 1027, 1040)]
    res = _run(rows, NEW)
    t = res["trades"][0]
    assert t["exit_reason"] == "OL target" and t["exit_price"] == 1043             # 1045 - 2, high 1044 touched it
    assert res["signals"][0]["outcome"] == "right" and res["signals"][0]["outcome_points"] == 32


def test_trigger_candle_stop_in_trades_and_grading():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1013, 985, 990)]
    res = _run(rows, NEW)
    t, s = res["trades"][0], res["signals"][0]
    assert t["exit_reason"] == "OL stop" and t["stop"] == 989 and t["exit_price"] <= 989
    assert s["outcome"] == "wrong" and s["outcome_points"] == -22                   # 989 - 1011


def test_skip_inside_the_next_levels_zone():
    rows = OPEN + [("09:17", 990, 1035, 989, 1031)]                                  # 1031 is 14 from 1045
    s = _run(rows, NEW)["signals"][0]
    assert s["status"] == "skipped" and "zone" in s["reason"]
    assert _run(rows, OLD(stop="signal_candle", near_target=False, next_close_exit=False))["signals"][0]["status"] == "entered"


# ---------- real moves and parallel trades (user, 2026-12-05) ----------
PAR = OLD(stop="signal_candle", cross="open_or_move", next_close_exit=False, near_target=False)


def test_two_candle_cross_is_a_real_move():
    # 09:17 closes below the start line (real close, zone -1); 09:18 crosses but closes in the band;
    # 09:19 opens above 995 and closes 17 past it: no body cross, but a real move up -> BUY
    rows = OPEN + [("09:17", 990, 991, 975, 976), ("09:18", 976, 1000, 975, 999), ("09:19", 999, 1013, 998, 1012)]
    sigs = _run(rows, PAR)["signals"]
    assert [(s["time"][11:16], s["side"], s["via"]) for s in sigs] == [("09:17", "SELL", "move"), ("09:19", "BUY", "move")]
    body_only = _run(rows, OLD(stop="signal_candle", cross="open", next_close_exit=False, near_target=False))["signals"]
    assert all(s["time"][11:16] != "09:19" for s in body_only)                # the old rule missed it


def test_parallel_trades_each_keep_their_own_exits():
    # long past 995 (09:17); a dip back into the band; a second body cross of 995 while the first is open
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1014, 993, 994),
                   ("09:19", 993, 1013, 990, 1012), ("09:20", 1012, 1044, 1011, 1040)]
    res = _run(rows, PAR)
    assert [s["status"] for s in res["signals"]] == ["entered", "entered"]
    t1, t2 = sorted(res["trades"], key=lambda t: t["entry_ts"])
    assert t1["stop"] == 989 and t2["stop"] == 990                             # each its own trigger candle low
    assert t1["exit_reason"] == t2["exit_reason"] == "OL target" and t1["exit_price"] == t2["exit_price"] == 1043
    assert t1["qty"] == t2["qty"] == 65 and t1["leg"] != t2["leg"]
    one = _run(rows, OLD(stop="signal_candle", parallel=False, next_close_exit=False, near_target=False))
    assert one["signals"][1]["status"] == "skipped" and one["signals"][1]["reason"] == "already in a trade"


def test_parallel_limit_and_square_off_closes_every_leg():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1013, 1008, 1010),
                   ("09:19", 1010, 1012, 960, 961), ("09:20", 961, 965, 955, 960)]
    res = _run(rows, OLD(next_close_exit=False, near_target=False, stop="opposite_level"))
    assert [s["status"] for s in res["signals"]] == ["entered", "entered"]      # long, then a parallel short
    assert len(res["trades"]) == 2 and {t["direction"] for t in res["trades"]} == {"LONG", "SHORT"}
    capped = _run(rows, OLD(next_close_exit=False, near_target=False, stop="opposite_level", max_open=1))
    assert "max 1" in capped["signals"][1]["reason"]
    opt = ol.simulate(_bars(rows), "NIFTY", OLD(next_close_exit=False, near_target=False, stop="opposite_level"),
                      contract="OPT")
    assert opt["signals"][1]["status"] == "skipped"                          # CE and PE can't net in one position


# ---------- stop at the signal close (user, 2026-12-05) ----------
def test_stop_at_the_signal_close_both_sides():
    r0, r10 = OLD(stop="signal_close", stop_offset=0), OLD(stop="signal_close")
    assert ol.entry_signal(990, 1020, 985, 1016, None, 1000, r0)["stop"] == 1016       # long
    assert ol.entry_signal(1060, 1062, 1030, 1034, None, 1000, r0)["stop"] == 1034     # short
    assert ol.entry_signal(990, 1020, 985, 1016, None, 1000, r10)["stop"] == 1006      # 10 below a buy
    assert ol.entry_signal(1060, 1062, 1030, 1034, None, 1000, r10)["stop"] == 1044    # 10 above a sell


def test_candle_stop_is_the_deciding_candle_low_or_high_uncapped():
    assert ol.entry_signal(960, 1020, 958, 1016, None, 1000, OLD())["stop"] == 958   # 58 away, no cap
    assert ol.entry_signal(1060, 1092, 1030, 1034, None, 1000, OLD())["stop"] == 1092


def test_signal_close_stop_on_touch_loses_almost_nothing():
    # short at 09:21-style: close 980, next candle opens 979.5 and trades back up to 990
    rows = OPEN + [("09:17", 1000, 1001, 979, 980), ("09:18", 979.5, 990, 979, 988)]
    res = _run(rows, OLD(stop="signal_close", stop_offset=0, next_close_exit=False))
    t, s = res["trades"][0], res["signals"][0]
    assert t["exit_reason"] == "OL stop" and t["stop"] == 980 and abs(t["points"]) < 1.2      # out at ~980, not 988
    assert s["outcome"] == "wrong" and s["outcome_points"] == 0


def test_signal_close_stop_on_a_close():
    rows = OPEN + [("09:17", 1000, 1001, 979, 980), ("09:18", 979.5, 990, 975, 978), ("09:19", 978, 985, 977, 984),
                   ("09:20", 984, 986, 980, 981)]
    r = OLD(stop="signal_close", stop_offset=0, next_close_exit=False, stop_on="close")
    res = _run(rows, r)
    t, s = res["trades"][0], res["signals"][0]
    assert t["exit_reason"] == "OL stop" and t["exit_ts"][11:16] == "09:20"      # 09:19 closed past 980 -> next open
    assert s["outcome"] == "wrong" and s["outcome_points"] == -4                  # graded at that close
