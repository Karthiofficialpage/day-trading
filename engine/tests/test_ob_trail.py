"""Order block filter and trailing stop (user, 2026-12-07)."""
from dataclasses import replace

from nselab import opening_lines as ol
from nselab.order_blocks import OrderBlocks

from .test_opening_lines import OPEN, R, _run


def _feed(ob, rows):
    for o, h, l, c in rows:
        ob.feed(o, h, l, c)


def test_up_break_makes_a_bullish_block_from_the_last_red_candle():
    ob = OrderBlocks()
    _feed(ob, [(99, 100, 97, 99), (100, 102, 98, 101), (101, 110, 100, 108), (108, 109, 104, 105),   # swing high 110 at index 2
               (105, 106, 101, 102), (102, 104, 99, 100),                          # last red: 102 -> 100
               (100, 112, 100, 111)])                                              # closes above 110: break
    assert len(ob.blocks) == 1
    b = ob.blocks[0]
    assert b.bull and (b.bottom, b.top) == (99, 104)
    assert ob.touched(True, 103, 106, 75) is b          # price came back into 99..104
    assert ob.touched(True, 105, 108, 75) is None       # stayed above the block
    assert ob.touched(False, 99, 104, 75) is None       # wrong side
    ob.feed(100, 101, 95, 96)                           # a close below the block breaks it
    assert ob.touched(True, 95, 104, 75) is None


def test_ob_filter_skips_entries_without_a_block():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011), ("09:18", 1012, 1030, 1010, 1028)]
    res = _run(rows, replace(R, ob_filter=True))
    assert not res["trades"]
    assert res["signals"][0]["status"] == "skipped" and res["signals"][0]["reason"].startswith("OB:")


def test_trailing_stop_follows_the_price_up_and_never_back():
    rows = OPEN + [("09:17", 990, 1012, 989, 1011),     # BUY signal; fill at 1012, stop 945 (opposite level), risk ~67
                   ("09:18", 1012, 1030, 1010, 1028),   # best 1030 -> stop moves to ~963
                   ("09:19", 1028, 1040, 1025, 1035),   # best 1040 -> ~973
                   ("09:20", 1035, 1036, 960, 965)]     # falls through the trailed stop
    fixed = _run(rows, replace(R, target="none"))
    trail = _run(rows, replace(R, target="none", trail="risk"))
    assert fixed["trades"][0]["exit_reason"] != "OL stop"            # 945 never reached
    t = trail["trades"][0]
    assert t["exit_reason"] == "OL stop"
    assert 970 < t["exit_price"] < 975                                  # 1040 - ~67, minus slippage


def test_trailing_points_for_a_short():
    rows = [("09:15", 1000, 1012, 995, 1010), ("09:16", 1010, 1011, 1001, 1002),   # green -> red: start = 1012
            ("09:17", 1020, 1021, 994, 996),      # red, crossed 1012, closed 16 below -> SELL
            ("09:18", 995, 996, 980, 982),        # fill ~995, best 980 -> stop 990
            ("09:19", 982, 992, 981, 991)]        # back up through 990
    res = _run(rows, replace(R, target="none", trail="points", trail_pts=10, next_close_exit=False))
    t = res["trades"][0]
    assert t["direction"] == "SHORT" and t["exit_reason"] == "OL stop" and 989 < t["exit_price"] < 992
