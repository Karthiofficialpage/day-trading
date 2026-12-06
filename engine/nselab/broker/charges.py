"""Zerodha-style charges per executed order, from conf/charges.yaml."""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import asdict, dataclass
from functools import lru_cache

import yaml

from ..config import CONFIG_DIR


@lru_cache(maxsize=1)
def schedule() -> dict:
    return yaml.safe_load((CONFIG_DIR / "charges.yaml").read_text())


def _rate(v, day: dt.date) -> float:
    if isinstance(v, list):
        cur = 0.0
        for e in sorted(v, key=lambda x: x["effective_from"]):
            if day.isoformat() >= str(e["effective_from"]):
                cur = float(e["value"])
        return cur
    return float(v or 0)


def _round_half_up(x: float) -> float:
    return float(math.floor(x + 0.5)) if x else 0.0


@dataclass
class Charges:
    brokerage: float = 0.0
    stt: float = 0.0
    txn: float = 0.0
    sebi: float = 0.0
    stamp: float = 0.0
    gst: float = 0.0

    @property
    def total(self) -> float:
        return round(self.brokerage + self.stt + self.txn + self.sebi + self.stamp + self.gst, 2)

    def __add__(self, o: "Charges") -> "Charges":
        return Charges(*(a + b for a, b in zip(asdict(self).values(), asdict(o).values())))

    def as_dict(self) -> dict:
        d = {k: round(v, 2) for k, v in asdict(self).items()}
        d["total"] = self.total
        return d


def bucket(segment: str, product: str) -> str:
    if segment in ("futures", "options"):
        return segment
    return "equity_delivery" if product == "CNC" else "equity_intraday"


def order_charges(segment: str, product: str, side: str, qty: int, price: float, day: dt.date) -> Charges:
    """Charges for one executed order (Zerodha charges brokerage per executed order)."""
    sch = schedule()
    r = sch[bucket(segment, product)]
    turnover = qty * price
    brokerage = min(turnover * _rate(r.get("brokerage_pct"), day) / 100, float(r.get("brokerage_cap", 0) or 0))
    if not r.get("brokerage_cap"):
        brokerage = 0.0
    if r.get("brokerage_flat"):
        brokerage = float(r["brokerage_flat"])
    stt_key = "stt_buy_pct" if side == "BUY" else "stt_sell_pct"
    stt = turnover * _rate(r.get(stt_key), day) / 100
    # STT is rounded to the nearest rupee on contract notes
    stt = _round_half_up(stt)
    txn = turnover * _rate(r.get("txn_pct"), day) / 100
    sebi = turnover * float(sch["sebi_per_crore"]) / 1e7
    stamp = turnover * _rate(r.get("stamp_buy_pct"), day) / 100 if side == "BUY" else 0.0
    stamp = _round_half_up(stamp)
    gst = (brokerage + txn + sebi) * float(sch["gst_pct"]) / 100
    return Charges(brokerage, stt, txn, sebi, stamp, gst)
