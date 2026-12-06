"""Going backwards in a replay: the account and the clock return to an earlier minute."""
import datetime as dt

from nselab.data.store import save_bars
from nselab.replay import ReplaySession

from .test_backtest import _scale, day_bars

DAY = "2026-07-01"


def _session() -> ReplaySession:
    save_bars("NIFTY", _scale(day_bars(DAY, [(0, 100), (60, 104), (374, 104)])), "csv")
    return ReplaySession(dt.date.fromisoformat(DAY), 200000, contract="UNITS")


def test_step_back_undoes_a_trade():
    s = _session()
    s.fast_forward("09:30")
    before = s.broker.funds()
    s.broker.place_order("NIFTY", "BUY", 1)
    for _ in range(20):
        s.step()
    assert any(p.qty for p in s.broker.positions.values())
    assert s.minute == 9 * 60 + 50

    s.back(20)                       # back to 09:30, just before the fill
    assert s.minute == 9 * 60 + 30
    assert not s.broker.trades
    # the order placed while paused at 09:30 is still waiting, like pausing a video there
    assert [o.status for o in s.broker.orders.values()] == ["OPEN"]
    assert not any(p.qty for p in s.broker.positions.values())
    assert s.broker.funds()["opening_balance"] == before["opening_balance"]
    assert len(s.equity_ts) == 15

    # playing forward again from there works and fills again
    s.step()
    assert any(p.qty for p in s.broker.positions.values())


def test_rewind_limits_and_jump_back_to_start():
    s = _session()
    s.fast_forward("10:00")
    s.rewind_to(9 * 60)              # before the open: clamps to the earliest point
    assert s.minute == s.earliest == 9 * 60 + 15
    s.back(5)                        # nothing earlier: stays put
    assert s.minute == 9 * 60 + 15
    t = s.tick(False)
    assert t["earliest"] == 9 * 60 + 15 and t["reversing"] is False


def test_changing_rules_reruns_the_day_so_orders_match_signals():
    s = _session()
    s.fast_forward("11:00")
    s.broker.place_order("NIFTY", "BUY", 1)          # a hand-placed order is dropped by the re-run
    s.set_auto({"timeframe": 1})
    assert s.minute == 11 * 60
    assert all(o.tag != "manual" for o in s.broker.orders.values())
    auto = [(x["closed_at"], x["status"]) for x in s.auto.signals]
    shadow = [(x["closed_at"], x["status"]) for x in s.shadow.signals]
    assert auto == shadow
    s.set_auto({"timeframe": 5})                       # new rules: same clock, signals and orders follow
    assert s.minute == 11 * 60 and s.auto.r.timeframe == 5 and s.shadow.r.timeframe == 5
