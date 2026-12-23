"""50/15 breakout rules (user, 2026-12-07): strong body, swing crossed the level, entry windows, ladder exit."""
from dataclasses import replace

from nselab import opening_lines as ol

from .test_opening_lines import OPEN, R, _run

SIG = ("09:17", 990, 1012, 989, 1011)     # start 995: green, crossed 995, closed 16 above -> BUY


def test_body_min_skips_a_weak_candle():
    assert ol.entry_signal(990, 1030, 985, 1011, None, 995, replace(R, body_min=0.55)) is None   # body 21 of 45
    assert ol.entry_signal(990, 1012, 989, 1011, None, 995, replace(R, body_min=0.55)) is not None


def test_windows_skip_entries_outside():
    res = _run(OPEN + [SIG, ("09:18", 1012, 1020, 1010, 1018)], replace(R, windows="13:00-15:00"))
    assert not res["trades"]
    assert res["signals"][0]["reason"].startswith("outside the entry windows")


def test_swing_must_have_been_on_the_other_side():
    rows = OPEN + [("09:17", 1000, 1012, 999, 1011), ("09:18", 1012, 1020, 1010, 1018)]   # never below 995
    res = _run(rows, replace(R, cross="line", swing_cross=30))
    assert not res["trades"] and res["signals"][0]["reason"].startswith("Swing")


def test_ladder_moves_the_stop_up_and_exits_on_it():
    rows = OPEN + [SIG,
                   ("09:18", 1012, 1030, 1010, 1028),   # fill ~1012, stop 945 (opposite level)
                   ("09:19", 1028, 1047, 1027, 1046),   # take 1045 reached: stop -> 1045, aim 1095
                   ("09:20", 1046, 1050, 1040, 1041)]   # back through 1045
    fixed = _run(rows, R)
    assert fixed["trades"][0]["exit_reason"] == "OL target"
    t = _run(rows, replace(R, trail="ladder", next_close_exit=False))["trades"][0]
    assert t["exit_reason"] == "OL ladder stop" and t["ladder"] == 1
    assert t["ladder_steps"][0]["stop"] == 1045 and t["ladder_steps"][0]["next_take"] == 1095
    assert 1040 <= t["exit_price"] <= 1045


def test_bos_filter_needs_a_break_the_trades_way():
    rows = OPEN + [SIG, ("09:18", 1012, 1020, 1010, 1018)]
    res = _run(rows, replace(R, bos_filter=True))
    assert not res["trades"] and res["signals"][0]["reason"].startswith("BOS: no break of structure up")
