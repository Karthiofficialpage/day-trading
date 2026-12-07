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


def test_five_minute_bars_have_their_own_store(tmp_path, monkeypatch):
    import pandas as pd
    from nselab.data import store, tv_fetch

    bars = tmp_path / "bars"
    bars.mkdir()
    monkeypatch.setattr(store, "BARS_DIR", bars)
    monkeypatch.setattr(tv_fetch, "DATA_DIR", tmp_path)
    raw = tmp_path / "tradingview_5m"
    raw.mkdir()
    t0 = int(pd.Timestamp("2026-12-04 09:15", tz="Asia/Kolkata").timestamp())
    pd.DataFrame({"time": [t0 + 300 * i for i in range(75)], "open": 1.0, "high": 2.0, "low": 0.5,
                  "close": 1.5, "volume": 10}).to_csv(raw / "NSE_NIFTY, 5_tv_x.csv", index=False)
    assert tv_fetch.import_timeframe("5m") == {"NSE_NIFTY, 5_tv_x.csv": 75}
    got = store.load_bars("NIFTY", tf="5m")
    assert len(got) == 75 and str(got["ts"].iloc[-1]) == "2026-12-04 15:25:00"
    assert store.load_bars("NIFTY").empty                          # 1-minute store untouched
    assert (tmp_path / "bars_5m" / "NIFTY" / "2026-12.parquet").exists()


def _five_minute_day(tmp_path, monkeypatch, day="2026-07-15"):
    import numpy as np
    import pandas as pd
    from nselab.data import store

    bars = tmp_path / "bars"
    bars.mkdir(exist_ok=True)
    monkeypatch.setattr(store, "BARS_DIR", bars)
    ts = pd.date_range(f"{day} 09:15", periods=75, freq="5min")
    close = 24000 + np.cumsum(np.r_[5, -2, np.full(73, 3.0)])        # green, red, then a steady climb
    df = pd.DataFrame({"ts": ts, "open": close - np.r_[2, -2, np.full(73, 1.0)], "close": close, "volume": 0})
    df["high"], df["low"] = df[["open", "close"]].max(axis=1) + 1, df[["open", "close"]].min(axis=1) - 1
    store.save_bars("NIFTY", df, "tradingview", replace_days=True, tf="5m")
    return df


def test_five_minute_setup_uses_0915_and_0920(tmp_path, monkeypatch):
    from nselab import opening_lines as ol
    df = _five_minute_day(tmp_path, monkeypatch)
    s = ol.setups(df, bar=5)[0]
    assert s["bar"] == 5 and s["combo"] == "green_red" and s["start"] == df["high"].iloc[0]
    assert ol.setups(df) == []                                       # 1-minute rules see no 09:16 candle


def test_five_minute_strategy_and_replay(tmp_path, monkeypatch):
    import datetime as dt
    from nselab import opening_lines as ol
    from nselab.data import store
    from nselab.replay import ReplaySession

    df = _five_minute_day(tmp_path, monkeypatch)
    out = ol.simulate(df, "NIFTY", ol.Rules.from_dict({"bar": 5}))
    assert all(pd_ts.minute % 5 == 0 for pd_ts in __import__("pandas").to_datetime([s["closed_at"] for s in out["signals"]]))
    assert store.load_resampled("NIFTY", "2026-07-15", "2026-07-15", 15)["end_ts"].iloc[0].minute == 29
    s = ReplaySession(dt.date(2026, 7, 15), 10000)
    assert s.bm == 5 and s.tick(False)["bar_minutes"] == 5
    s.step(); s.step()
    assert s.minute == 555 + 10
    s.back(1)
    assert s.minute == 560
