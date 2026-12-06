from nselab.data.tv_fetch import _frame, _msg, _split


def test_frames_round_trip():
    raw = _msg("set_auth_token", ["x"]) + _frame("~h~7") + _frame({"m": "series_completed", "p": ["cs", "sds_1"]})
    parts = _split(raw)
    assert parts[0] == '{"m":"set_auth_token","p":["x"]}'
    assert parts[1] == "~h~7"
    assert parts[2].startswith('{"m":"series_completed"')


def test_length_counts_characters():
    s = '{"m":"x","p":["₹"]}'
    assert _split(_frame(s)) == [s]
