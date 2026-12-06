"""Simulated broker modelled on Zerodha Kite's order model. Paper money only, in INR.

Orders: MARKET, LIMIT, SL (trigger + limit), SL-M (trigger, market)
Products: MIS (intraday, auto square-off), NRML (futures carry), CNC (equity delivery)
Statuses: OPEN, TRIGGER PENDING, COMPLETE, CANCELLED, REJECTED

Fills are simulated on 1-minute bars:
- an order placed after bar T closes becomes eligible from bar T+1
- MARKET fills at the bar open +/- slippage
- LIMIT fills at the open if already through the price, otherwise at the price if the bar touches it
- SL / SL-M trigger when the bar trades through the trigger; SL-M then fills like MARKET
  (at the worse of open/trigger), SL becomes a LIMIT order
- If a stop and a target of the same bracket both touch in one bar, the stop is assumed to fill first
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from typing import Callable

import pandas as pd

from .. import instruments
from ..instruments import Instrument, round_tick
from .charges import Charges, order_charges

ORDER_TYPES = ("MARKET", "LIMIT", "SL", "SL-M")
PRODUCTS = ("MIS", "NRML", "CNC")
ACTIVE = ("OPEN", "TRIGGER PENDING")


class _Counter:
    """Like itertools.count, but copyable (replays snapshot the broker to go back in time)."""

    def __init__(self, start: int = 1):
        self.n = start

    def __iter__(self):
        return self

    def __next__(self) -> int:
        n, self.n = self.n, self.n + 1
        return n


@dataclass
class Order:
    id: str
    symbol: str
    side: str
    qty: int
    order_type: str
    product: str
    price: float | None
    trigger: float | None
    placed_at: pd.Timestamp
    status: str = "OPEN"
    filled_qty: int = 0
    avg_price: float = 0.0
    updated_at: pd.Timestamp | None = None
    tag: str = "manual"
    reason: str = ""
    oco: str | None = None
    meta: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return {
            "id": self.id, "symbol": self.symbol, "side": self.side, "qty": self.qty,
            "order_type": self.order_type, "product": self.product, "price": self.price,
            "trigger": self.trigger, "status": self.status, "filled_qty": self.filled_qty,
            "avg_price": round(self.avg_price, 2), "placed_at": _iso(self.placed_at),
            "updated_at": _iso(self.updated_at), "tag": self.tag, "reason": self.reason, "oco": self.oco,
            "option": self.meta.get("option"), "premium": self.meta.get("premium"),
            "option_side": self.meta.get("option_side"),
        }


@dataclass
class Fill:
    order_id: str
    symbol: str
    side: str
    qty: int
    price: float
    ts: pd.Timestamp
    charges: Charges
    tag: str


@dataclass
class Position:
    symbol: str
    product: str
    qty: int = 0
    avg_price: float = 0.0
    realized: float = 0.0
    buy_qty: int = 0
    buy_value: float = 0.0
    sell_qty: int = 0
    sell_value: float = 0.0
    charges: float = 0.0
    ltp: float = 0.0
    mult: float = 1.0           # rupees per index point per unit (options: delta)
    option: str | None = None   # options: the CE/PE bought, e.g. "NIFTY 25750 CE"

    @property
    def unrealized(self) -> float:
        return (self.ltp - self.avg_price) * self.qty * self.mult if self.qty else 0.0


@dataclass
class Trade:
    """A round trip: from flat to flat."""
    symbol: str
    direction: str            # LONG / SHORT
    qty: int
    entry_ts: pd.Timestamp
    entry_price: float
    exit_ts: pd.Timestamp | None = None
    exit_price: float = 0.0
    gross: float = 0.0
    charges: float = 0.0
    exit_reason: str = ""
    entry_tag: str = ""
    meta: dict = field(default_factory=dict)
    _entry_val: float = 0.0
    _entry_qty: int = 0
    _exit_val: float = 0.0
    _exit_qty: int = 0

    @property
    def net(self) -> float:
        return self.gross - self.charges

    def as_dict(self) -> dict:
        d = {
            "symbol": self.symbol, "direction": self.direction, "qty": self.qty,
            "entry_ts": _iso(self.entry_ts), "entry_price": round(self.entry_price, 2),
            "exit_ts": _iso(self.exit_ts), "exit_price": round(self.exit_price, 2),
            "gross": round(self.gross, 2), "charges": round(self.charges, 2), "net": round(self.net, 2),
            "exit_reason": self.exit_reason, "entry_tag": self.entry_tag,
        }
        d.update(self.meta)
        return d


def _iso(t) -> str | None:
    return None if t is None else pd.Timestamp(t).isoformat()


class OrderError(ValueError):
    pass


class SimBroker:
    def __init__(self, capital: float, slippage_pct: float = 0.01,
                 on_event: Callable[[str, dict], None] | None = None, contract: str = "FUT"):
        self.contract = contract
        self.opening_capital = float(capital)
        self.slippage_pct = float(slippage_pct)
        self.on_event = on_event
        self.orders: dict[str, Order] = {}
        self.positions: dict[tuple[str, str], Position] = {}
        self.fills: list[Fill] = []
        self.trades: list[Trade] = []
        # (symbol, product) -> the net round trip; (symbol, product, leg) -> one of several parallel trades.
        # Positions stay netted per instrument, as on Kite; a leg is only our own bookkeeping, carried on
        # each order as meta["leg"], so every parallel trade keeps its own entry, exits and P&L.
        self.open_trades: dict[tuple, Trade] = {}
        self.charges = Charges()
        self.realized = 0.0
        self.now: pd.Timestamp = pd.Timestamp("1970-01-01")
        self.ltp: dict[str, float] = {}
        self._ids = _Counter(1)
        self._oco_ids = _Counter(1)

    # ---------- helpers ----------
    def _emit(self, kind: str, payload: dict) -> None:
        if self.on_event:
            self.on_event(kind, payload)

    def ins(self, symbol: str) -> Instrument:
        return instruments.contract(symbol, self.contract)

    def margin_pct(self, ins: Instrument, product: str) -> float:
        if product == "CNC":
            return 100.0
        return ins.margin_pct

    def used_margin(self) -> float:
        tot = 0.0
        for p in self.positions.values():
            if p.qty:
                tot += abs(p.qty) * self.ins(p.symbol).unit_margin(p.avg_price if self.contract == "OPT" else (p.ltp or p.avg_price), p.product)
        return tot

    def blocked_margin(self) -> float:
        tot = 0.0
        for o in self.orders.values():
            if o.status in ACTIVE and o.meta.get("opening_qty"):
                px = o.price or o.trigger or self.ltp.get(o.symbol, 0)
                tot += o.meta["opening_qty"] * self.ins(o.symbol).unit_margin(px, o.product)
        return tot

    def unrealized(self) -> float:
        return sum(p.unrealized for p in self.positions.values())

    def equity(self) -> float:
        return self.opening_capital + self.realized - self.charges.total + self.unrealized()

    def available(self) -> float:
        return self.opening_capital + self.realized - self.charges.total + min(0.0, self.unrealized()) \
            - self.used_margin() - self.blocked_margin()

    def position(self, symbol: str, product: str = "MIS") -> Position:
        key = (symbol, product)
        if key not in self.positions:
            self.positions[key] = Position(symbol, product, ltp=self.ltp.get(symbol, 0.0),
                                           mult=self.ins(symbol).point_value)
        return self.positions[key]

    def has_open(self, symbol: str) -> bool:
        """A net position, or parallel trades that net to zero (a long and a short)."""
        return bool(self.net_qty(symbol)) or any(t.symbol == symbol for t in self.open_trades.values())

    def net_qty(self, symbol: str) -> int:
        return sum(p.qty for (s, _), p in self.positions.items() if s == symbol)

    def required_margin(self, symbol: str, side: str, qty: int, product: str, price: float) -> float:
        ins = self.ins(symbol)
        pos = self.position(symbol, product).qty
        reducible = abs(pos) if (pos > 0 and side == "SELL") or (pos < 0 and side == "BUY") else 0
        opening = max(0, qty - reducible)
        return opening * ins.unit_margin(price, product)

    # ---------- order API (Kite-like) ----------
    def place_order(self, symbol: str, side: str, qty: int, order_type: str = "MARKET", product: str = "MIS",
                    price: float | None = None, trigger: float | None = None, tag: str = "manual",
                    oco: str | None = None, meta: dict | None = None) -> Order:
        side, order_type, product = side.upper(), order_type.upper(), product.upper()
        oid = f"{next(self._ids):06d}"
        o = Order(oid, symbol, side, int(qty), order_type, product,
                  round_tick(price) if price else None, round_tick(trigger) if trigger else None,
                  self.now, tag=tag, oco=oco, meta=dict(meta or {}))
        o.updated_at = self.now
        try:
            ins = self.ins(symbol)
            if side not in ("BUY", "SELL"):
                raise OrderError("side must be BUY or SELL")
            if order_type not in ORDER_TYPES:
                raise OrderError(f"order type must be one of {ORDER_TYPES}")
            if product not in PRODUCTS:
                raise OrderError(f"product must be one of {PRODUCTS}")
            if ins.is_index and product == "CNC":
                raise OrderError("CNC is for equity delivery; use MIS or NRML for futures")
            if qty <= 0 or qty % ins.lot_size:
                raise OrderError(f"quantity must be a positive multiple of the lot size ({ins.lot_size})")
            if order_type in ("LIMIT", "SL") and not price:
                raise OrderError("price is required for LIMIT and SL orders")
            if order_type in ("SL", "SL-M") and not trigger:
                raise OrderError("trigger price is required for SL and SL-M orders")
            ltp = self.ltp.get(symbol)
            if order_type in ("SL", "SL-M") and ltp:
                if side == "BUY" and trigger <= ltp:
                    raise OrderError(f"trigger {trigger} must be above LTP {ltp} for a BUY stop")
                if side == "SELL" and trigger >= ltp:
                    raise OrderError(f"trigger {trigger} must be below LTP {ltp} for a SELL stop")
            ref = price or trigger or ltp
            if not ref:
                raise OrderError("no price yet for this symbol")
            need = self.required_margin(symbol, side, qty, product, ref)
            pos = self.position(symbol, product).qty
            reducible = abs(pos) if (pos > 0 and side == "SELL") or (pos < 0 and side == "BUY") else 0
            o.meta["opening_qty"] = max(0, qty - reducible)
            if ins.contract == "OPT":       # options are only bought: entries BUY a CE/PE, exits SELL it
                p = self.position(symbol, product)
                o.meta["option_side"] = "SELL" if reducible else "BUY"
                if reducible and p.option:
                    o.meta["option"] = p.option
                    if price or trigger:
                        o.meta["premium"] = round_tick(ins.option_premium(p.avg_price, price or trigger, p.qty > 0))
            if need > 0 and need > self.available() + 1e-6:   # exits that only reduce a position need no margin
                raise OrderError(f"Insufficient funds. Required margin ₹{need:,.2f}, available ₹{self.available():,.2f}")
            o.status = "TRIGGER PENDING" if order_type in ("SL", "SL-M") else "OPEN"
        except (OrderError, KeyError) as e:
            o.status, o.reason = "REJECTED", str(e).strip("'\"")
        self.orders[oid] = o
        self._emit("order", o.as_dict())
        return o

    def modify_order(self, oid: str, qty: int | None = None, price: float | None = None,
                     trigger: float | None = None, order_type: str | None = None) -> Order:
        o = self.orders[oid]
        if o.status not in ACTIVE:
            raise OrderError(f"order {oid} is {o.status}; only open orders can be modified")
        if qty:
            o.qty = int(qty)
        if price:
            o.price = round_tick(price)
        if trigger:
            o.trigger = round_tick(trigger)
        if order_type:
            o.order_type = order_type.upper()
        o.updated_at = self.now
        self._emit("order", o.as_dict())
        return o

    def cancel_order(self, oid: str, reason: str = "Cancelled by user") -> Order:
        o = self.orders[oid]
        if o.status in ACTIVE:
            o.status, o.reason, o.updated_at = "CANCELLED", reason, self.now
            self._emit("order", o.as_dict())
        return o

    def new_oco(self) -> str:
        return f"oco{next(self._oco_ids)}"

    # ---------- simulation ----------
    def _slip(self, side: str, px: float) -> float:
        return px * (1 + self.slippage_pct / 100) if side == "BUY" else px * (1 - self.slippage_pct / 100)

    def process_bar(self, symbol: str, ts: pd.Timestamp, o_: float, h: float, l: float, c: float) -> list[Fill]:
        """Match eligible orders for `symbol` against one 1-minute bar, then mark to its close."""
        fills: list[Fill] = []
        active = [o for o in self.orders.values()
                  if o.symbol == symbol and o.status in ACTIVE and o.placed_at <= ts]
        rank = {"MARKET": 0, "SL-M": 1, "SL": 1, "LIMIT": 2}
        for o in sorted(active, key=lambda x: (rank[x.order_type], x.id)):
            if o.status not in ACTIVE:      # cancelled by an OCO sibling during this bar
                continue
            px = None
            if o.order_type == "MARKET":
                px = self._slip(o.side, o_)
            elif o.order_type in ("SL", "SL-M"):
                hit = h >= o.trigger if o.side == "BUY" else l <= o.trigger
                if hit:
                    base = max(o_, o.trigger) if o.side == "BUY" else min(o_, o.trigger)
                    if o.order_type == "SL-M":
                        px = self._slip(o.side, base)
                    else:
                        o.status = "OPEN"
                        o.meta["triggered"] = True
                        if (o.side == "BUY" and base <= o.price) or (o.side == "SELL" and base >= o.price):
                            px = base
                        elif (o.side == "BUY" and l <= o.price) or (o.side == "SELL" and h >= o.price):
                            px = o.price
            elif o.order_type == "LIMIT":
                if o.side == "BUY":
                    px = o_ if o_ <= o.price else (o.price if l <= o.price else None)
                else:
                    px = o_ if o_ >= o.price else (o.price if h >= o.price else None)
            if px is not None:
                px = min(max(px, l), h) if o.order_type == "LIMIT" else px
                fills.append(self._fill(o, round_tick(px), ts))
        self.mark(symbol, c)
        return fills

    def _fill(self, o: Order, px: float, ts: pd.Timestamp) -> Fill:
        ins = self.ins(o.symbol)
        cpx = px
        if ins.contract == "OPT":
            p = self.position(o.symbol, o.product)
            closing = p.qty and (p.qty > 0) != (o.side == "BUY")
            o.meta["option_side"] = "SELL" if closing else "BUY"
            if closing:
                o.meta["option"] = p.option
                o.meta["premium"] = round_tick(ins.option_premium(p.avg_price, px, p.qty > 0))
            else:
                o.meta["option"] = ins.option_name(px, o.side == "BUY")
                o.meta["premium"] = round_tick(ins.premium)
            cpx = o.meta["premium"]
        ch = order_charges(ins.segment, o.product, o.side, o.qty, cpx, ts.date())
        o.status, o.filled_qty, o.avg_price, o.updated_at = "COMPLETE", o.qty, px, ts
        f = Fill(o.id, o.symbol, o.side, o.qty, px, ts, ch, o.tag)
        self.fills.append(f)
        self.charges = self.charges + ch
        self._apply(o, f)
        if o.oco:
            for sib in self.orders.values():
                if sib.oco == o.oco and sib.id != o.id and sib.status in ACTIVE:
                    self.cancel_order(sib.id, f"OCO: {o.tag} filled")
        self._emit("order", o.as_dict())
        self._emit("fill", {"order_id": o.id, "symbol": o.symbol, "side": o.side, "qty": o.qty,
                            "price": px, "ts": _iso(ts), "charges": ch.total, "tag": o.tag})
        return f

    def _apply(self, o: Order, f: Fill) -> None:
        p = self.position(o.symbol, o.product)
        signed = f.qty if f.side == "BUY" else -f.qty
        if f.side == "BUY":
            p.buy_qty += f.qty
            p.buy_value += f.qty * f.price
        else:
            p.sell_qty += f.qty
            p.sell_value += f.qty * f.price
        p.charges += f.charges.total
        leg = o.meta.get("leg")
        if leg is not None:
            self._apply_net(p, o, f, signed)
            self._book_leg(o, f, (o.symbol, o.product, leg))
            return
        if p.qty and (p.qty > 0) != (signed > 0) and any(len(k) == 3 and k[:2] == (o.symbol, o.product) for k in self.open_trades):
            # a manual / square-off order against parallel trades: close them all at this price when flat
            self._apply_net(p, o, f, signed)
            if p.qty == 0:
                for k in [k for k in self.open_trades if len(k) == 3 and k[:2] == (o.symbol, o.product)]:
                    t = self.open_trades[k]
                    self._book_leg(o, Fill(f.order_id, f.symbol, "SELL" if t.direction == "LONG" else "BUY",
                                           t.qty - t._exit_qty, f.price, f.ts, f.charges, f.tag), k,
                                   charge_share=(t.qty - t._exit_qty) / f.qty)
            return
        key = (o.symbol, o.product)
        remaining = signed
        # closing part
        if p.qty and (p.qty > 0) != (signed > 0):
            close_qty = min(abs(p.qty), abs(signed))
            pnl = (f.price - p.avg_price) * close_qty * (1 if p.qty > 0 else -1) * p.mult
            if p.option:                      # a bought option can lose at most its premium
                pnl = max(pnl, -self.ins(o.symbol).premium * close_qty)
            p.realized += pnl
            self.realized += pnl
            t = self.open_trades.get(key)
            if t:
                if "premium" in o.meta:
                    t.meta["premium_out"] = o.meta["premium"]
                t._exit_val += close_qty * f.price
                t._exit_qty += close_qty
                t.gross += pnl
            p.qty += close_qty if p.qty < 0 else -close_qty
            remaining = signed + (close_qty if signed < 0 else -close_qty)
            if t:
                t.charges += f.charges.total * close_qty / f.qty
            if p.qty == 0:
                p.avg_price = 0.0
                p.option = None
                if t:
                    t.exit_ts, t.exit_price = f.ts, t._exit_val / t._exit_qty
                    t.exit_reason = o.tag if o.tag != "manual" else "manual exit"
                    self.trades.append(t)
                    del self.open_trades[key]
                    self._emit("trade", t.as_dict())
        # opening part
        if remaining:
            new_qty = p.qty + remaining
            p.avg_price = (p.avg_price * abs(p.qty) + f.price * abs(remaining)) / abs(new_qty)
            p.qty = new_qty
            if o.meta.get("option"):
                p.option = o.meta["option"]
            t = self.open_trades.get(key)
            if not t:
                t = Trade(o.symbol, "LONG" if remaining > 0 else "SHORT", 0, f.ts, f.price,
                          entry_tag=o.tag, meta=dict(o.meta.get("trade_meta", {})))
                if o.meta.get("option"):
                    t.meta.update(option=o.meta["option"], premium_in=o.meta["premium"])
                self.open_trades[key] = t
            t._entry_val += abs(remaining) * f.price
            t._entry_qty += abs(remaining)
            t.qty = t._entry_qty
            t.entry_price = t._entry_val / t._entry_qty
            t.charges += f.charges.total * abs(remaining) / f.qty
        p.ltp = f.price
        self.ltp[o.symbol] = self.ltp.get(o.symbol, f.price)

    def _apply_net(self, p: Position, o: Order, f: Fill, signed: int) -> None:
        """Net position and realised P&L only (no round-trip bookkeeping)."""
        remaining = signed
        if p.qty and (p.qty > 0) != (signed > 0):
            close_qty = min(abs(p.qty), abs(signed))
            pnl = (f.price - p.avg_price) * close_qty * (1 if p.qty > 0 else -1) * p.mult
            if p.option:
                pnl = max(pnl, -self.ins(o.symbol).premium * close_qty)
            p.realized += pnl
            self.realized += pnl
            p.qty += close_qty if p.qty < 0 else -close_qty
            remaining = signed + (close_qty if signed < 0 else -close_qty)
            if p.qty == 0:
                p.avg_price = 0.0
                p.option = None
        if remaining:
            new_qty = p.qty + remaining
            p.avg_price = (p.avg_price * abs(p.qty) + f.price * abs(remaining)) / abs(new_qty)
            p.qty = new_qty
            if o.meta.get("option"):
                p.option = o.meta["option"]
        p.ltp = f.price
        self.ltp[o.symbol] = self.ltp.get(o.symbol, f.price)

    def _book_leg(self, o: Order, f: Fill, key: tuple, charge_share: float = 1.0) -> None:
        """One parallel trade: opened by its entry order, closed by orders carrying the same leg."""
        ins = self.ins(o.symbol)
        t = self.open_trades.get(key)
        ch = f.charges.total * charge_share
        if t is None or (f.side == "BUY") == (t.direction == "LONG"):
            if t is None:
                t = Trade(o.symbol, "LONG" if f.side == "BUY" else "SHORT", 0, f.ts, f.price,
                          entry_tag=o.tag, meta=dict(o.meta.get("trade_meta", {})))
                t.meta["leg"] = key[2]
                if o.meta.get("option"):
                    t.meta.update(option=o.meta["option"], premium_in=o.meta["premium"])
                self.open_trades[key] = t
            t._entry_val += f.qty * f.price
            t._entry_qty += f.qty
            t.qty = t._entry_qty
            t.entry_price = t._entry_val / t._entry_qty
            t.charges += ch
            return
        d = 1 if t.direction == "LONG" else -1
        q = min(f.qty, t.qty - t._exit_qty)
        pnl = (f.price - t.entry_price) * q * d * ins.point_value
        if t.meta.get("option"):
            pnl = max(pnl, -ins.premium * q)
            t.meta["premium_out"] = round_tick(ins.option_premium(t.entry_price, f.price, d > 0))
        t._exit_val += q * f.price
        t._exit_qty += q
        t.gross += pnl
        t.charges += ch
        if t._exit_qty >= t.qty:
            t.exit_ts, t.exit_price = f.ts, t._exit_val / t._exit_qty
            t.exit_reason = o.tag if o.tag != "manual" else "manual exit"
            self.trades.append(t)
            del self.open_trades[key]
            self._emit("trade", t.as_dict())

    def close_leg(self, symbol: str, product: str, leg, ts: pd.Timestamp, price: float | None = None,
                  reason: str = "exit") -> Fill | None:
        """Close one parallel trade at once at `price` (default LTP) +/- slippage."""
        t = self.open_trades.get((symbol, product, leg))
        if t is None:
            return None
        for o in list(self.orders.values()):
            if o.symbol == symbol and o.status in ACTIVE and o.meta.get("leg") == leg:
                self.cancel_order(o.id, reason)
        side = "SELL" if t.direction == "LONG" else "BUY"
        px = price if price is not None else self.ltp.get(symbol, t.entry_price)
        saved = self.now
        self.now = ts
        o = Order(f"{next(self._ids):06d}", symbol, side, t.qty - t._exit_qty, "MARKET", product, None, None, ts,
                  tag=reason, updated_at=ts, meta={"leg": leg})
        self.orders[o.id] = o
        f = self._fill(o, round_tick(self._slip(side, px)), ts)
        self.now = saved
        return f

    def mark(self, symbol: str, price: float) -> None:
        self.ltp[symbol] = price
        for (s, _), p in self.positions.items():
            if s == symbol:
                p.ltp = price

    def square_off(self, symbol: str | None, ts: pd.Timestamp, price: float | None = None,
                   reason: str = "auto square-off", products=("MIS",)) -> list[Fill]:
        """Cancel open orders and close positions immediately at `price` (default LTP) +/- slippage."""
        out = []
        for o in list(self.orders.values()):
            if o.status in ACTIVE and (symbol is None or o.symbol == symbol) and o.product in products:
                self.cancel_order(o.id, reason)
        for k in [k for k in self.open_trades if len(k) == 3 and (symbol is None or k[0] == symbol) and k[1] in products]:
            f = self.close_leg(k[0], k[1], k[2], ts, price if (price is not None and k[0] == symbol) else None, reason)
            if f:
                out.append(f)
        for (s, prod), p in list(self.positions.items()):
            if p.qty and (symbol is None or s == symbol) and prod in products:
                side = "SELL" if p.qty > 0 else "BUY"
                px = price if (price is not None and s == symbol) else self.ltp.get(s, p.ltp)
                saved = self.now
                self.now = ts
                o = Order(f"{next(self._ids):06d}", s, side, abs(p.qty), "MARKET", prod, None, None, ts,
                          tag=reason, updated_at=ts)
                self.orders[o.id] = o
                out.append(self._fill(o, round_tick(self._slip(side, px)), ts))
                self.now = saved
        return out

    # ---------- snapshots ----------
    def funds(self) -> dict:
        return {
            "opening_balance": round(self.opening_capital, 2),
            "realized_pnl": round(self.realized, 2),
            "unrealized_pnl": round(self.unrealized(), 2),
            "charges": self.charges.as_dict(),
            "used_margin": round(self.used_margin(), 2),
            "blocked_margin": round(self.blocked_margin(), 2),
            "available_margin": round(self.available(), 2),
            "net_pnl": round(self.realized - self.charges.total + self.unrealized(), 2),
            "equity": round(self.equity(), 2),
        }

    def positions_view(self) -> list[dict]:
        out = []
        for (s, prod), p in self.positions.items():
            if p.qty or p.buy_qty or p.sell_qty:
                ins = self.ins(s)
                opt = {}
                if ins.contract == "OPT" and p.qty and p.option:
                    opt = {"option": p.option, "premium_avg": round(ins.premium, 2),
                           "premium_ltp": round_tick(ins.option_premium(p.avg_price, p.ltp, p.qty > 0))}
                out.append({
                    **opt,
                    "symbol": s, "display": opt.get("option") or ins.display, "product": prod, "qty": p.qty,
                    "lots": p.qty // ins.lot_size if ins.is_index else None,
                    "avg_price": round(p.avg_price, 2), "ltp": round(p.ltp, 2),
                    "realized": round(p.realized, 2), "unrealized": round(p.unrealized, 2),
                    "pnl": round(p.realized + p.unrealized, 2), "charges": round(p.charges, 2),
                    "buy_qty": p.buy_qty, "sell_qty": p.sell_qty,
                    "buy_avg": round(p.buy_value / p.buy_qty, 2) if p.buy_qty else 0,
                    "sell_avg": round(p.sell_value / p.sell_qty, 2) if p.sell_qty else 0,
                })
        return out

    def orders_view(self) -> list[dict]:
        return [o.as_dict() for o in sorted(self.orders.values(), key=lambda x: x.id, reverse=True)]


def estimate(symbol: str, side: str, qty: int, price: float, product: str, day: dt.date | None = None,
             contract: str = "FUT") -> dict:
    """Margin + round-trip charge estimate for the order window."""
    ins = instruments.contract(symbol, contract)
    day = day or dt.date.today()
    other = "SELL" if side == "BUY" else "BUY"
    px = ins.premium if ins.contract == "OPT" else price     # options: charges are on the premium
    c1 = order_charges(ins.segment, product, "BUY" if ins.contract == "OPT" else side, qty, px, day)
    c2 = order_charges(ins.segment, product, "SELL" if ins.contract == "OPT" else other, qty, px, day)
    out = {"margin": round(qty * ins.unit_margin(price, product), 2), "value": round(qty * px, 2),
           "charges_this_order": c1.as_dict(), "charges_round_trip": (c1 + c2).as_dict(),
           "breakeven_points": round((c1 + c2).total / (qty * ins.point_value), 2) if qty else 0}
    if ins.contract == "OPT":
        out.update(option=ins.option_name(price, side == "BUY"), premium=ins.premium)
    return out
