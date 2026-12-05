import numpy as np
import pandas as pd
import pytest

from nselab.backtest import Backtest, BacktestConfig
from nselab.data.store import save_bars
from nselab.sessions import parse_sessions, resample


def day_bars(day: str, path: list[tuple[int, float]]) -> pd.DataFrame:
    """Linear-interpolated 1m closes through (minute_offset, price) anchors; tight highs/lows."""
    mins = np.arange(375)
    xs, ys = zip(*path)
    close = np.interp(mins, xs, ys)
    open_ = np.concatenate([[close[0]], close[:-1]])
    ts = pd.Timestamp(day) + pd.Timedelta(minutes=555) + pd.to_timedelta(mins, unit="m")
    return pd.DataFrame({"ts": ts, "open": open_, "high": np.maximum(open_, close) + 0.0002,
                         "low": np.minimum(open_, close) - 0.0002, "close": close, "volume": 1000})


def _scale(b: pd.DataFrame, k: float = 250) -> pd.DataFrame:
    """Turn the ~100-price fixtures into NIFTY-like prices (~25,000)."""
    b = b.copy()
    for c in ("open", "high", "low", "close"):
        b[c] = b[c] * k
    return b


def test_sessions_and_resample():
    s = parse_sessions("09:15-11:15,12:15-14:15")
    assert [x.label for x in s] == ["09:15-11:15", "12:15-14:15"]
    with pytest.raises(ValueError):
        parse_sessions("09:00-10:00")
    b = day_bars("2026-06-01", [(0, 100), (374, 100)])
    r = resample(b, 5)
    assert len(r) == 75 and r["ts"].iloc[1] == pd.Timestamp("2026-06-01 09:20")


def test_orb_long_hits_target():
    # range 99.5-100.5 in first 15 min, breakout at 09:30-09:35, then rally to 106
    bars = day_bars("2026-06-01", [(0, 100), (5, 100.5), (10, 99.5), (14, 100), (19, 101.5), (60, 106), (374, 106)])
    scaled = _scale(bars)
    save_bars("NIFTY", scaled, "csv")
    or_low = round(scaled["low"].iloc[:15].min(), 2)
    cfg = BacktestConfig(symbols=["NIFTY"], strategy="orb", start="2026-06-01", end="2026-06-01",
                         sessions="09:15-11:15", capital=500000, sizing="fixed_qty", sizing_value=1,
                         slippage_pct=0, params={"stop_mode": "signal", "target_r": 2, "or_minutes": 15})
    r = Backtest(cfg).run()
    t = r["trades"]
    assert len(t) == 1
    row = t.iloc[0]
    assert row["direction"] == "LONG" and row["exit_reason"] == "target"
    assert row["entry_ts"] == "2026-06-01T09:35:00"          # next 1m bar after the 5m close
    risk = row["entry_price"] - or_low                              # signal stop = OR low
    assert row["exit_price"] == pytest.approx(row["entry_price"] + 2 * risk, abs=0.06)
    assert row["net"] == pytest.approx(row["gross"] - row["charges"])


def test_session_end_exit_and_second_session_only():
    # no breakout in S1 range? use flat morning, breakdown in afternoon session
    bars = day_bars("2026-06-02", [(0, 100), (5, 100.5), (10, 99.5), (14, 100), (190, 100), (200, 98), (374, 98)])
    save_bars("NIFTY", _scale(bars), "csv")
    cfg = BacktestConfig(symbols=["NIFTY"], strategy="orb", start="2026-06-02", end="2026-06-02",
                         sessions="12:15-14:15", capital=500000, sizing="fixed_qty", sizing_value=1,
                         slippage_pct=0, params={"stop_mode": "signal", "target_r": 0})
    t = Backtest(cfg).run()["trades"]
    assert len(t) == 1
    assert t.iloc[0]["direction"] == "SHORT" and t.iloc[0]["exit_reason"] == "session end"
    assert t.iloc[0]["exit_ts"] == "2026-06-02T14:15:00"
