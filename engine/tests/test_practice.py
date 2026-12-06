"""Practice account: orders and trades go to the database as they happen; the day settles into cash."""
import datetime as dt

from nselab import practice
from nselab.data.store import save_bars
from nselab.replay import ReplaySession

from .test_backtest import _scale, day_bars

DAY = "2026-07-02"


def _practice_session() -> ReplaySession:
    save_bars("NIFTY", _scale(day_bars(DAY, [(0, 100), (60, 104), (374, 104)])), "csv")
    practice.reset(200000)
    acct = practice.account()
    s = ReplaySession(dt.date.fromisoformat(DAY), acct["cash"], contract="UNITS")
    s.practice = practice.open_day(DAY, "UNITS")
    return s


def test_trades_are_recorded_and_the_day_settles_into_cash():
    s = _practice_session()
    day_id = s.practice["day_id"]
    s.fast_forward("09:30")
    s.broker.place_order("NIFTY", "BUY", 10)
    s.fast_forward("10:30")
    s.broker.place_order("NIFTY", "SELL", 10)
    s.step()
    assert len(practice.trades(day_id)) == 1
    assert [o["status"] for o in practice.orders(day_id)] == ["COMPLETE", "COMPLETE"]

    net = round(s.broker.funds()["net_pnl"], 2)
    s.fast_forward("15:30")                         # the close settles the day by itself
    assert s.practice is None
    day = practice.days()[0]
    assert day["ended_at"] and day["trades"] == 1
    assert abs(practice.account()["cash"] - (200000 + net)) < 0.01


def test_journal_notes_and_funds():
    s = _practice_session()
    s.fast_forward("09:30")
    s.broker.place_order("NIFTY", "BUY", 5)
    s.fast_forward("10:00")
    s.broker.place_order("NIFTY", "SELL", 5)
    s.step()
    t = practice.trades(s.practice["day_id"])[0]
    out = practice.update_trade(t["id"], {"setup": "E1", "note": "chased it", "rating": 2, "bogus": "x"})
    assert out["setup"] == "E1" and out["note"] == "chased it" and out["rating"] == 2
    s.close_practice()
    cash = practice.account()["cash"]
    assert practice.add_funds(5000)["cash"] == round(cash + 5000, 2)
    st = practice.stats()
    assert st["trades"] >= 1 and st["by_setup"]


def test_deleting_a_day_takes_its_pnl_back_out_of_cash():
    s = _practice_session()
    cash0 = practice.account()["cash"]
    day_id = s.practice["day_id"]
    s.fast_forward("09:30")
    s.broker.place_order("NIFTY", "BUY", 10)
    s.fast_forward("11:00")
    s.broker.place_order("NIFTY", "SELL", 10)
    s.step()
    s.close_practice()
    assert practice.account()["cash"] != cash0
    practice.delete_day(day_id)
    assert abs(practice.account()["cash"] - cash0) < 0.01
    assert practice.trades(day_id) == [] and practice.orders(day_id) == []
    assert all(d["id"] != day_id for d in practice.days())
    assert practice.ledger()[0]["kind"] == "day deleted"


def test_orphaned_day_settles_and_a_trade_can_be_deleted():
    s = _practice_session()
    cash0 = practice.account()["cash"]
    day_id = s.practice["day_id"]
    s.fast_forward("09:30")
    s.broker.place_order("NIFTY", "BUY", 10)
    s.fast_forward("10:30")
    s.broker.place_order("NIFTY", "SELL", 10)
    s.step()
    net = practice.trades(day_id)[0]["net"]
    s.practice = None                                  # the app closed mid-day: the day was never settled
    practice.settle_orphans()
    day = next(d for d in practice.days() if d["id"] == day_id)
    assert day["ended_at"] and abs(practice.account()["cash"] - (cash0 + net)) < 0.01
    practice.delete_trade(practice.trades(day_id)[0]["id"])
    assert abs(practice.account()["cash"] - cash0) < 0.01
    day = next(d for d in practice.days() if d["id"] == day_id)
    assert day["trades"] == 0 and abs(day["net"]) < 0.01
