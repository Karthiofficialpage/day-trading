import pandas as pd

from nselab import opening_lines as ol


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


R = ol.Rules()


def test_e1_up_needs_green_close_15_past_a_crossed_level():
    s = ol.entry_signal(990, 1020, 985, 1016, None, 1000, R)          # green, opened below 1000, closed 1016
    assert s["side"] == "BUY" and s["level"] == 1000 and s["target"] == 1050 and s["stop"] == 950
    assert ol.entry_signal(990, 1020, 985, 1014, None, 1000, R) is None   # only 14 past the level
    assert ol.entry_signal(1002, 1020, 1001, 1018, None, 1000, R) is None  # did not cross 1000 on this candle
    assert ol.entry_signal(1016, 1020, 985, 990, None, 1000, R) is None    # red candle can't go long


def test_e1_down():
    s = ol.entry_signal(1060, 1062, 1030, 1034, None, 1000, R)         # red, crossed 1050, closed 16 below
    assert s["side"] == "SELL" and s["level"] == 1050 and s["target"] == 1000 and s["stop"] == 1100


def test_e1_cross_modes():
    r = ol.Rules(cross="prev_close")
    assert ol.entry_signal(1002, 1020, 1001, 1018, 995, 1000, r)["level"] == 1000
    r = ol.Rules(cross="wick")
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
    r2 = ol.Rules(cross="wick")
    s = ol.entry_signal(1040, 1066, 1039, 1062, None, 995, r2)          # crossed 1045 by wick, close 17 above
    assert s["target"] == 1095


def test_doji_day_never_trades():
    rows = [("09:15", 1000, 1012, 995, 1000), ("09:16", 1000, 1006, 999, 1005), ("09:17", 990, 1060, 989, 1050)]
    assert _run(rows)["signals"] == []


def test_signal_close_fill_mode():
    res = _run(OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1020, 1050, 1019, 1048)], ol.Rules(fill="signal_close"))
    assert res["trades"][0]["entry_price"] == 1011


def test_small_capital_trades_units():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028), ("09:19", 1028, 1050, 1027, 1048)]
    fut = ol.simulate(_bars(rows), "NIFTY", R, capital=5_000)  # 1 lot needs 65 × 1011 × 12% ≈ ₹7,900
    assert fut["trades"] == [] and "not enough capital" in fut["signals"][0]["reason"]
    units = ol.simulate(_bars(rows), "NIFTY", ol.Rules(size="max"), capital=10_000, contract="UNITS")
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


WAIT = ol.Rules(stop="points", stop_pts=15, wait_candles=5, next_close_exit=False)


def test_wait_ignores_early_dip_then_hits_target():
    # entry ~1012; a dip to 990 (past the 15-pt stop) inside the 5-candle wait is ignored
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1015, 990, 1000), ("09:19", 1000, 1010, 995, 1005),
                   ("09:20", 1005, 1020, 1004, 1018), ("09:21", 1018, 1025, 1015, 1022), ("09:22", 1022, 1030, 1020, 1028),
                   ("09:23", 1028, 1050, 1027, 1048)]
    res = _run(rows, WAIT)
    assert res["trades"][0]["exit_reason"] == "OL target"
    assert res["signals"][0]["outcome"] == "right"
    # the plain 15-point stop without a wait would have been stopped in the dip
    assert _run(rows, ol.Rules(stop="points", stop_pts=15))["trades"][0]["exit_reason"] == "OL stop"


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
    res = _run(rows, ol.Rules(target_fill="close"))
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
               ol.Rules(next_close_exit=False))
    assert off["trades"][0]["exit_reason"] == "open"      # without the rule the trade stays on


def test_next_candle_reads_the_trade_candle_size():
    flat = [(f"09:{m}", 1000, 1001, 999, 1000) for m in (17, 18, 19)]
    sig5 = [("09:20", 990, 1000, 989, 995), ("09:21", 995, 1000, 994, 999), ("09:22", 999, 1005, 998, 1004),
            ("09:23", 1004, 1008, 1003, 1007), ("09:24", 1007, 1012, 1006, 1011)]          # 5m: 990 -> 1011
    nxt = [("09:25", 1012, 1013, 1002, 1003), ("09:26", 1003, 1012, 1002, 1010),             # 1m dip: no exit yet
           ("09:27", 1010, 1012, 1006, 1008), ("09:28", 1008, 1010, 1006, 1007), ("09:29", 1007, 1009, 1006, 1008),
           ("09:30", 1008, 1009, 1004, 1005)]                                                  # 5m closes 1008 < 1011
    res = _run(OPEN + flat + sig5 + nxt, ol.Rules(timeframe=5))
    t = res["trades"][0]
    assert t["exit_reason"] == "OL next close" and t["exit_ts"].endswith("09:30:00")


def test_no_daily_limit_by_default():
    assert ol.Rules().max_trades == 0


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
