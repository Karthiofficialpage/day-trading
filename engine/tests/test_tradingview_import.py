import pandas as pd
import pytest

from nselab.data import csv_import, store


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    data, bars = tmp_path / "data", tmp_path / "bars"
    data.mkdir()
    bars.mkdir()
    monkeypatch.setattr(store, "BARS_DIR", bars)
    monkeypatch.setattr(csv_import, "BARS_DIR", bars)
    monkeypatch.setattr(csv_import, "DATA_DIR", data)
    monkeypatch.setattr(csv_import, "STATE", tmp_path / "state.json")
    return data


def _ours(data):
    rows = []
    for day in ("2026-12-02", "2026-12-03"):
        for m in range(375 - 15):                                     # stops at 15:14, like the real CSV
            ts = pd.Timestamp(f"{day} 09:15") + pd.Timedelta(minutes=m)
            rows.append((ts.strftime("%Y-%m-%d %H:%M:%S"), 100, 101, 99, 100, 0))
    pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume"]).to_csv(data / "NIFTY 50_minute.csv", index=False)


def _tv(path, days, unix=True, low=98.0):
    rows = []
    for day in days:
        for m in range(375):
            ts = pd.Timestamp(f"{day} 09:15", tz="Asia/Kolkata") + pd.Timedelta(minutes=m)
            t = int(ts.timestamp()) if unix else ts.isoformat()
            rows.append((t, 100, 101, low if m == 0 else 99, 100, 1.0))
    pd.DataFrame(rows, columns=["time", "open", "high", "low", "close", "EMA"]).to_csv(path, index=False)


def test_detects_and_reads_both_time_formats(tmp_path):
    for unix in (True, False):
        p = tmp_path / f"NSE_NIFTY, 1_{unix}.csv"
        _tv(p, ["2026-12-03"], unix=unix)
        assert csv_import.is_tradingview(p)
        df = csv_import.read_tradingview(p)
        assert df["ts"].iloc[0] == pd.Timestamp("2026-12-03 09:15") and len(df) == 375   # IST wall clock
        assert df["low"].iloc[0] == 98.0


def test_rejects_5_minute_export(tmp_path):
    p = tmp_path / "NSE_NIFTY, 5.csv"
    ts = [int((pd.Timestamp("2026-12-03 09:15", tz="Asia/Kolkata") + pd.Timedelta(minutes=5 * i)).timestamp()) for i in range(10)]
    pd.DataFrame({"time": ts, "open": 1, "high": 1, "low": 1, "close": 1}).to_csv(p, index=False)
    with pytest.raises(ValueError, match="1-minute"):
        csv_import.read_tradingview(p)


def test_tradingview_replaces_its_days_and_fills_gaps(dirs):
    _ours(dirs)
    (dirs / "tradingview").mkdir()
    _tv(dirs / "tradingview" / "NSE_NIFTY, 1_abc.csv", ["2026-12-03", "2026-12-04"])
    files = csv_import.folder_files()
    assert {f["kind"] for f in files} == {"csv", "tradingview"} and all(f["symbol"] == "NIFTY" for f in files)
    csv_import.import_folder()
    cov = store.coverage("NIFTY")["days"]
    assert cov == {"2026-12-02": 360, "2026-12-03": 375, "2026-12-04": 375}   # our day kept, TV day whole, new day added
    b = store.load_bars("NIFTY", "2026-12-03", "2026-12-03")
    assert b["low"].iloc[0] == 98.0
    s = csv_import._state()["tradingview/NSE_NIFTY, 1_abc.csv"]["summary"]
    assert s["replaced_days"] == 1 and s["new_days"] == 1 and s["opening_differs"] == 1 and s["max_opening_diff"] == 1.0
    # rebuilding again gives the same result (our CSV first, TradingView on top)
    csv_import.import_folder(force=True)
    assert store.coverage("NIFTY")["days"] == cov


def test_upload_is_kept_and_applied(dirs, tmp_path):
    _ours(dirs)
    csv_import.import_folder()
    up = tmp_path / "export.csv"
    _tv(up, ["2026-12-03"], unix=False)
    r = csv_import.import_tradingview_upload("NIFTY", up, "export.csv")
    assert r["file"].startswith("tradingview/") and r["replaced_days"] == 1
    assert csv_import.symbol_for(dirs / r["file"]) == "NIFTY"
    assert store.coverage("NIFTY")["days"]["2026-12-03"] == 375
