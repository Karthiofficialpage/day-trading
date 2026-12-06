"""Practice account: hand trading with fake money, kept in a SQLite database (data/practice.db).

One account. Its cash carries from one practice day to the next, like a real trading account.
Every order and every closed trade of a practice day is written as it happens, so nothing is lost if
the app is closed mid-day. A practice day can't be rewound (no second tries), and the strategy's
auto-trading is off: you place every order yourself.

Tables
  account   cash, starting capital
  ledger    every change to cash: start, deposits, withdrawals, each day's net P&L, resets
  days      one row per practice day: cash before and after, realised P&L, charges, trades
  orders    every order of a practice day (Kite fields), updated as it fills or is cancelled
  trades    every round trip, with your journal: setup, notes, tags, rating, mistake
"""
from __future__ import annotations

import datetime as dt
import sqlite3
from contextlib import contextmanager

from .config import DATA_DIR

DB = DATA_DIR / "practice.db"
DEFAULT_CAPITAL = 100000.0

SCHEMA = """
CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY CHECK (id = 1), capital REAL NOT NULL, cash REAL NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, cash_after REAL NOT NULL,
  note TEXT DEFAULT '', day_id INTEGER);
CREATE TABLE IF NOT EXISTS days (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, contract TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
  cash_before REAL NOT NULL, cash_after REAL, realized REAL DEFAULT 0, charges REAL DEFAULT 0, net REAL DEFAULT 0,
  trades INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, day_id INTEGER NOT NULL, order_id TEXT NOT NULL, symbol TEXT, side TEXT, qty INTEGER,
  order_type TEXT, product TEXT, price REAL, trigger REAL, status TEXT, filled_qty INTEGER, avg_price REAL,
  placed_at TEXT, updated_at TEXT, tag TEXT, reason TEXT, option TEXT,
  UNIQUE (day_id, order_id));
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY, day_id INTEGER NOT NULL, symbol TEXT, direction TEXT, qty INTEGER,
  entry_ts TEXT, entry_price REAL, exit_ts TEXT, exit_price REAL, points REAL, gross REAL, charges REAL, net REAL,
  exit_reason TEXT, option TEXT, setup TEXT DEFAULT '', note TEXT DEFAULT '', tags TEXT DEFAULT '',
  rating INTEGER DEFAULT 0, mistake TEXT DEFAULT '');
"""


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


@contextmanager
def db():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    try:
        con.executescript(SCHEMA)
        yield con
        con.commit()
    finally:
        con.close()


def _rows(cur) -> list[dict]:
    return [dict(r) for r in cur.fetchall()]


def account() -> dict:
    """The account (created with ₹1,00,000 the first time)."""
    with db() as con:
        a = con.execute("SELECT * FROM account WHERE id = 1").fetchone()
        if a is None:
            con.execute("INSERT INTO account VALUES (1, ?, ?, ?)", (DEFAULT_CAPITAL, DEFAULT_CAPITAL, _now()))
            con.execute("INSERT INTO ledger (at, kind, amount, cash_after, note) VALUES (?, 'start', ?, ?, 'Account opened')",
                        (_now(), DEFAULT_CAPITAL, DEFAULT_CAPITAL))
            a = con.execute("SELECT * FROM account WHERE id = 1").fetchone()
        return dict(a)


def _set_cash(con, cash: float, kind: str, amount: float, note: str = "", day_id: int | None = None) -> None:
    con.execute("UPDATE account SET cash = ? WHERE id = 1", (round(cash, 2),))
    con.execute("INSERT INTO ledger (at, kind, amount, cash_after, note, day_id) VALUES (?, ?, ?, ?, ?, ?)",
                (_now(), kind, round(amount, 2), round(cash, 2), note, day_id))


def add_funds(amount: float, note: str = "") -> dict:
    a = account()
    if a["cash"] + amount < 0:
        raise ValueError(f"You can withdraw at most ₹{a['cash']:,.2f}")
    with db() as con:
        _set_cash(con, a["cash"] + amount, "deposit" if amount >= 0 else "withdrawal", amount, note)
    return account()


def reset(capital: float = DEFAULT_CAPITAL) -> dict:
    """Start over with fresh cash. Past days and trades stay in the journal."""
    account()
    with db() as con:
        _set_cash(con, capital, "reset", capital, "Account reset")
        con.execute("UPDATE account SET capital = ? WHERE id = 1", (capital,))
    return account()


def open_day(date: str, contract: str) -> dict:
    a = account()
    with db() as con:
        cur = con.execute("INSERT INTO days (date, contract, started_at, cash_before) VALUES (?, ?, ?, ?)",
                          (date, contract, _now(), a["cash"]))
        return {"day_id": cur.lastrowid, "date": date, "cash_before": a["cash"]}


def record(day_id: int, kind: str, p: dict) -> None:
    """Broker event of a practice day: an order (placed / changed / filled / cancelled) or a closed trade."""
    with db() as con:
        if kind == "order":
            con.execute(
                """INSERT INTO orders (day_id, order_id, symbol, side, qty, order_type, product, price, trigger, status,
                   filled_qty, avg_price, placed_at, updated_at, tag, reason, option)
                   VALUES (:day, :id, :symbol, :side, :qty, :order_type, :product, :price, :trigger, :status, :filled_qty,
                   :avg_price, :placed_at, :updated_at, :tag, :reason, :option)
                   ON CONFLICT (day_id, order_id) DO UPDATE SET qty = excluded.qty, order_type = excluded.order_type,
                   price = excluded.price, trigger = excluded.trigger, status = excluded.status,
                   filled_qty = excluded.filled_qty, avg_price = excluded.avg_price, updated_at = excluded.updated_at,
                   reason = excluded.reason""",
                {**{k: p.get(k) for k in ("id", "symbol", "side", "qty", "order_type", "product", "price", "trigger", "status",
                                          "filled_qty", "avg_price", "placed_at", "updated_at", "tag", "reason", "option")},
                 "day": day_id})
        elif kind == "trade":
            d = 1 if p["direction"] == "LONG" else -1
            con.execute(
                """INSERT INTO trades (day_id, symbol, direction, qty, entry_ts, entry_price, exit_ts, exit_price, points,
                   gross, charges, net, exit_reason, option) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (day_id, p["symbol"], p["direction"], p["qty"], p["entry_ts"], p["entry_price"], p["exit_ts"],
                 p["exit_price"], round((p["exit_price"] - p["entry_price"]) * d, 2), p["gross"], p["charges"], p["net"],
                 p.get("exit_reason", ""), p.get("option")))


def close_day(day_id: int, funds: dict) -> dict:
    """Settle a practice day: the account's cash moves by the day's net P&L (after charges)."""
    with db() as con:
        day = con.execute("SELECT * FROM days WHERE id = ?", (day_id,)).fetchone()
        if day is None or day["ended_at"]:
            return dict(day) if day else {}
        t = con.execute("SELECT COUNT(*) n, COALESCE(SUM(net > 0), 0) w FROM trades WHERE day_id = ?", (day_id,)).fetchone()
        charges = float(funds["charges"]["total"]) if isinstance(funds.get("charges"), dict) else 0.0
        realized = float(funds["realized_pnl"])
        net = round(realized - charges, 2)
        cash = day["cash_before"] + net
        con.execute("""UPDATE days SET ended_at = ?, cash_after = ?, realized = ?, charges = ?, net = ?, trades = ?, wins = ?
                       WHERE id = ?""", (_now(), round(cash, 2), round(realized, 2), round(charges, 2), net, t["n"], t["w"], day_id))
        _set_cash(con, cash, "day", net, f"Practice day {day['date']}", day_id)
        return dict(con.execute("SELECT * FROM days WHERE id = ?", (day_id,)).fetchone())


def delete_day(day_id: int) -> dict:
    """Delete a practice day: its orders and trades go, and a settled day's net P&L is taken back out of
    the cash (a ledger line records it), as if the day had never been traded."""
    with db() as con:
        day = con.execute("SELECT * FROM days WHERE id = ?", (day_id,)).fetchone()
        if day is None:
            raise KeyError(day_id)
        if day["ended_at"]:
            cash = con.execute("SELECT cash FROM account WHERE id = 1").fetchone()["cash"]
            _set_cash(con, cash - day["net"], "day deleted", -day["net"], f"Deleted practice day {day['date']}")
        con.execute("DELETE FROM trades WHERE day_id = ?", (day_id,))
        con.execute("DELETE FROM orders WHERE day_id = ?", (day_id,))
        con.execute("UPDATE ledger SET day_id = NULL WHERE day_id = ?", (day_id,))
        con.execute("DELETE FROM days WHERE id = ?", (day_id,))
        return dict(day)


def settle_orphans(live_id: int | None = None) -> list[dict]:
    """Days left open because the app was closed or restarted mid-day: settle them from their saved trades
    (anything still open then was never booked, as if squared off at the entry)."""
    out = []
    with db() as con:
        rows = con.execute("SELECT * FROM days WHERE ended_at IS NULL AND id IS NOT ?", (live_id,)).fetchall()
        for day in rows:
            t = con.execute("""SELECT COUNT(*) n, COALESCE(SUM(net > 0), 0) w, COALESCE(SUM(gross), 0) g,
                               COALESCE(SUM(charges), 0) c, COALESCE(SUM(net), 0) net FROM trades WHERE day_id = ?""",
                            (day["id"],)).fetchone()
            cash = con.execute("SELECT cash FROM account WHERE id = 1").fetchone()["cash"] + t["net"]
            con.execute("""UPDATE days SET ended_at = ?, cash_before = ?, cash_after = ?, realized = ?, charges = ?, net = ?,
                           trades = ?, wins = ? WHERE id = ?""",
                        (_now(), round(cash - t["net"], 2), round(cash, 2), round(t["g"], 2), round(t["c"], 2),
                         round(t["net"], 2), t["n"], t["w"], day["id"]))
            _set_cash(con, cash, "day", t["net"], f"Practice day {day['date']} (settled after the app closed)", day["id"])
            out.append(dict(day))
    return out


def delete_trade(trade_id: int) -> dict:
    """Delete one trade of a settled day: its net comes back out of the cash and the day's totals."""
    with db() as con:
        t = con.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
        if t is None:
            raise KeyError(trade_id)
        day = con.execute("SELECT * FROM days WHERE id = ?", (t["day_id"],)).fetchone()
        if day is not None and not day["ended_at"]:
            raise ValueError("This trade's day is still running: end or discard the day first.")
        if day is not None:
            con.execute("""UPDATE days SET net = net - ?, realized = realized - ?, charges = charges - ?, trades = trades - 1,
                           wins = wins - ?, cash_after = cash_after - ? WHERE id = ?""",
                        (t["net"], t["gross"], t["charges"], 1 if t["net"] > 0 else 0, t["net"], day["id"]))
        cash = con.execute("SELECT cash FROM account WHERE id = 1").fetchone()["cash"]
        _set_cash(con, cash - t["net"], "trade deleted", -t["net"],
                  f"Deleted a {t['direction'].lower()} trade of {day['date'] if day else '?'}", t["day_id"])
        con.execute("DELETE FROM trades WHERE id = ?", (trade_id,))
        return dict(t)


def days() -> list[dict]:
    with db() as con:
        return _rows(con.execute("SELECT * FROM days ORDER BY id DESC"))


def practiced_dates() -> set[str]:
    with db() as con:
        return {r[0] for r in con.execute("SELECT DISTINCT date FROM days")}


def trades(day_id: int | None = None) -> list[dict]:
    with db() as con:
        q = "SELECT t.*, d.date FROM trades t JOIN days d ON d.id = t.day_id"
        if day_id is not None:
            return _rows(con.execute(q + " WHERE t.day_id = ? ORDER BY t.id DESC", (day_id,)))
        return _rows(con.execute(q + " ORDER BY t.id DESC"))


def orders(day_id: int) -> list[dict]:
    with db() as con:
        return _rows(con.execute("SELECT * FROM orders WHERE day_id = ? ORDER BY id", (day_id,)))


JOURNAL_FIELDS = ("setup", "note", "tags", "rating", "mistake")


def update_trade(trade_id: int, patch: dict) -> dict:
    sets = {k: v for k, v in patch.items() if k in JOURNAL_FIELDS and v is not None}
    with db() as con:
        if sets:
            con.execute(f"UPDATE trades SET {', '.join(f'{k} = ?' for k in sets)} WHERE id = ?", (*sets.values(), trade_id))
        r = con.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
        if r is None:
            raise KeyError(trade_id)
        return dict(r)


def update_day_note(day_id: int, note: str) -> None:
    with db() as con:
        con.execute("UPDATE days SET note = ? WHERE id = ?", (note, day_id))


def ledger() -> list[dict]:
    with db() as con:
        return _rows(con.execute("SELECT * FROM ledger ORDER BY id DESC"))


def stats() -> dict:
    """Totals across every practice trade: win rate, average win / loss, expectancy, best and worst."""
    with db() as con:
        t = _rows(con.execute("SELECT net, points, setup, direction FROM trades"))
        d = _rows(con.execute("SELECT net FROM days WHERE ended_at IS NOT NULL"))
    wins = [x["net"] for x in t if x["net"] > 0]
    losses = [x["net"] for x in t if x["net"] <= 0]
    n = len(t)
    by_setup: dict[str, dict] = {}
    for x in t:
        s = by_setup.setdefault(x["setup"] or "—", {"setup": x["setup"] or "—", "trades": 0, "wins": 0, "net": 0.0})
        s["trades"] += 1
        s["wins"] += x["net"] > 0
        s["net"] = round(s["net"] + x["net"], 2)
    return {
        "trades": n, "wins": len(wins), "losses": len(losses),
        "win_rate": round(len(wins) / n * 100, 1) if n else None,
        "net": round(sum(x["net"] for x in t), 2), "points": round(sum(x["points"] for x in t), 2),
        "avg_win": round(sum(wins) / len(wins), 2) if wins else None,
        "avg_loss": round(sum(losses) / len(losses), 2) if losses else None,
        "profit_factor": round(sum(wins) / -sum(losses), 2) if losses and sum(losses) < 0 else None,
        "expectancy": round(sum(x["net"] for x in t) / n, 2) if n else None,
        "best": max((x["net"] for x in t), default=None), "worst": min((x["net"] for x in t), default=None),
        "days": len(d), "green_days": sum(1 for x in d if x["net"] > 0),
        "by_setup": sorted(by_setup.values(), key=lambda s: -s["trades"]),
    }
