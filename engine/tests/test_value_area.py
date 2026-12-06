import pandas as pd

from nselab import opening_lines as ol
from nselab.value_area import ValueArea, next_level, profile

R = ol.Rules(entry_e1=False, entry_va=True, va_accept=True)


def _va():
    return {"poc": 1025.0, "vah": 1040.0, "val": 1010.0}


def test_profile_poc_and_value_area():
    # 10 minutes around 1020-1030, a couple of excursions: POC in the busy rows, 70% around it
    bars = [(None, 1020, 1030, 1020, 1025)] * 10 + [(None, 1030, 1060, 1030, 1050), (None, 1000, 1020, 990, 1000)]
    p = profile(bars, bucket=5)
    assert 1020 <= p["poc"] <= 1030
    assert p["val"] <= 1020 and p["vah"] >= 1030 and p["val"] > 990 and p["vah"] < 1060


def test_v1_rejection_wick_at_val():
    v = ValueArea(_va(), R)
    s = v.on_candle(1015, 1018, 1004, 1014, None)       # wick below VAL 1010, closed back inside
    assert s["side"] == "BUY" and s["rule"] == "V1" and s["stop"] == 1002 and s["target"] == 1025


def test_first_touch_is_not_a_trade():
    v = ValueArea(_va(), R)
    assert v.on_candle(1015, 1016, 1009, 1009.5, None) is None   # touched VAL, closed outside: no buy yet


def test_v2_rejection_at_vah():
    s = ValueArea(_va(), R).on_candle(1035, 1046, 1033, 1036, None)
    assert s["side"] == "SELL" and s["rule"] == "V2" and s["stop"] == 1048 and s["target"] == 1025


def test_v4_failed_breakout_runs_to_other_side():
    v = ValueArea(_va(), R)
    assert v.on_candle(1038, 1052, 1037, 1045, None) is None     # closed above VAH once
    s = v.on_candle(1045, 1047, 1030, 1032, None)                 # couldn't hold: back inside
    assert s["rule"] == "V4" and s["side"] == "SELL" and s["stop"] == 1054 and s["target"] == 1010


def test_v3_acceptance_flips_vah_to_support():
    v = ValueArea(_va(), R)
    assert v.on_candle(1038, 1050, 1037, 1045, None) is None
    assert v.on_candle(1045, 1055, 1044, 1052, None) is None     # two closes above: accepted
    assert v.accepted == "above"
    s = v.on_candle(1050, 1051, 1039, 1046, 1000)                 # dips to old VAH, closes above it
    assert s["rule"] == "V3" and s["side"] == "BUY" and s["stop"] == 1037 and s["target"] == 1050   # the nearest level, however close


def test_next_level():
    assert next_level(1046, 1000, 50, True) == 1050
    assert next_level(1046, 1000, 50, False) == 1000
    assert next_level(1050, None, 50, True) == 1100


def _bars(rows, date):
    return pd.DataFrame({"ts": pd.to_datetime([f"{date} {r[0]}" for r in rows]), "open": [r[1] for r in rows],
                         "high": [r[2] for r in rows], "low": [r[3] for r in rows], "close": [r[4] for r in rows]})


def test_trader_takes_a_v1_trade_with_wick_stop():
    # day 1: a whole session balanced around 1010-1040 (value), day 2 opens inside and wicks under VAL
    rows1 = [(f"{9 + (15 + i) // 60:02d}:{(15 + i) % 60:02d}", 1025, 1040 if i % 2 else 1030, 1010 if i % 3 == 0 else 1020, 1025) for i in range(60)]
    d1 = _bars(rows1, "2026-03-02")
    p = profile(d1)
    rows2 = [("09:15", 1025, 1027, 1023, 1024), ("09:16", 1024, 1026, 1022, 1025)]
    rows2 += [(f"09:{m}", 1024, 1025, 1020, 1021) for m in range(17, 20)]
    rows2 += [("09:20", 1021, 1022, p["val"] - 6, p["val"] + 3)]                   # 09:15-09:20 candle closes 09:20
    rows2 += [(f"09:{m}", p["val"] + 3, p["val"] + 4, p["val"] + 2, p["val"] + 3) for m in range(21, 30)]
    d2 = _bars(rows2, "2026-03-03")
    out = ol.simulate(pd.concat([d1, d2], ignore_index=True), "NIFTY", R, capital=1e6, contract="UNITS")
    v = [s for s in out["signals"] if s["rule"].startswith("V")]
    assert v and v[0]["rule"] == "V1" and v[0]["status"] == "entered"
    assert v[0]["stop"] == round(p["val"] - 6 - R.va_stop_buffer, 2)
    assert out["trades"] and out["trades"][0]["direction"] == "LONG"
