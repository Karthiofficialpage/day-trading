import datetime as dt

import pandas as pd
import pytest

from nselab.broker.charges import order_charges
from nselab.broker.sim import SimBroker

T0 = pd.Timestamp("2026-06-01 09:15")


def bar(b: SimBroker, sym, minute, o, h, l, c):
    ts = T0 + pd.Timedelta(minutes=minute)
    fills = b.process_bar(sym, ts, o, h, l, c)
    b.now = ts + pd.Timedelta(minutes=1)
    return fills


def test_equity_intraday_charges_match_zerodha_calculator():
    d = dt.date(2026, 6, 1)
    buy = order_charges("equity", "MIS", "BUY", 100, 1000, d)
    sell = order_charges("equity", "MIS", "SELL", 100, 1010, d)
    tot = buy + sell
    assert round(tot.brokerage, 2) == 40.0
    assert tot.stt == 25.0
    assert round(tot.txn, 2) == 5.97
    assert tot.stamp == 3.0
    assert round(tot.gst, 2) == 8.31
    assert tot.total == 82.48


def test_futures_stt_follows_effective_date():
    before = order_charges("futures", "NRML", "SELL", 65, 25000, dt.date(2026, 3, 2))
    after = order_charges("futures", "NRML", "SELL", 65, 25000, dt.date(2026, 6, 1))
    assert before.stt == 325.0      # 0.02% of 16,25,000
    assert after.stt == 813.0       # 0.05% (rounded)
    buy = order_charges("futures", "NRML", "BUY", 65, 25000, dt.date(2026, 6, 1))
    assert buy.stamp == 33.0 and buy.stt == 0


def test_market_order_fills_next_bar_open_with_slippage():
    b = SimBroker(500000, slippage_pct=0.0)
    bar(b, "NIFTY", 0, 25000, 25002, 24999, 25001)
    o = b.place_order("NIFTY", "BUY", 65)
    assert o.status == "OPEN"
    fills = bar(b, "NIFTY", 1, 25001.5, 25003, 25000, 25002)
    assert len(fills) == 1 and fills[0].price == 25001.5
    assert b.position("NIFTY").qty == 65


def test_limit_and_stop_brackets_oco_stop_first():
    b = SimBroker(1_000_000, slippage_pct=0.0)
    bar(b, "NIFTY", 0, 25000, 25000, 25000, 25000)
    b.place_order("NIFTY", "BUY", 65)
    bar(b, "NIFTY", 1, 25000, 25001, 24999, 25000)
    oco = b.new_oco()
    stop = b.place_order("NIFTY", "SELL", 65, "SL-M", trigger=24950, tag="stop", oco=oco)
    tgt = b.place_order("NIFTY", "SELL", 65, "LIMIT", price=25100, tag="target", oco=oco)
    assert stop.status == "TRIGGER PENDING" and tgt.status == "OPEN"
    bar(b, "NIFTY", 2, 25000, 25110, 24940, 25050)        # both touched: stop assumed first
    assert stop.status == "COMPLETE" and tgt.status == "CANCELLED"
    assert b.trades[0].exit_reason == "stop" and b.trades[0].gross == pytest.approx(-50 * 65)


def test_gap_through_stop_fills_at_open():
    b = SimBroker(1_000_000, slippage_pct=0.0)
    bar(b, "NIFTY", 0, 25000, 25000, 25000, 25000)
    b.place_order("NIFTY", "BUY", 65)
    bar(b, "NIFTY", 1, 25000, 25000, 25000, 25000)
    b.place_order("NIFTY", "SELL", 65, "SL-M", trigger=24900, tag="stop")
    fills = bar(b, "NIFTY", 2, 24800, 24850, 24750, 24820)
    assert fills[0].price == 24800


def test_insufficient_margin_rejected_and_lot_size_enforced():
    b = SimBroker(10000)
    bar(b, "NIFTY", 0, 25000, 25000, 25000, 25000)
    o = b.place_order("NIFTY", "BUY", 65, product="NRML")       # needs ~1.95 lakh margin
    assert o.status == "REJECTED" and "Insufficient funds" in o.reason
    o2 = b.place_order("NIFTY", "BUY", 10, product="NRML")
    assert o2.status == "REJECTED" and "lot size" in o2.reason


def test_short_trade_and_square_off_pnl():
    b = SimBroker(500000, slippage_pct=0.0)
    bar(b, "NIFTY", 0, 25000, 25000, 25000, 25000)
    b.place_order("NIFTY", "SELL", 65)
    bar(b, "NIFTY", 1, 25000, 25010, 24990, 24950)
    b.square_off("NIFTY", T0 + pd.Timedelta(minutes=2), price=24900)
    t = b.trades[0]
    assert t.direction == "SHORT" and t.gross == pytest.approx(100 * 65)
    assert t.net == pytest.approx(t.gross - t.charges)
    f = b.funds()
    assert f["realized_pnl"] == 6500 and f["unrealized_pnl"] == 0
