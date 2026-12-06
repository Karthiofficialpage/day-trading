"""Tradable instruments: symbols, lot sizes, margin, data-source keys."""
from __future__ import annotations

from dataclasses import dataclass, replace
from functools import lru_cache

import yaml

from .config import CONFIG_DIR


@dataclass(frozen=True)
class Instrument:
    symbol: str          # our symbol: NIFTY, BANKNIFTY, RELIANCE, M&M ...
    name: str
    kind: str            # "index" (traded as futures, lots) or "equity" (shares)
    lot_size: int        # 1 for equities
    margin_pct: float    # % of contract value blocked as margin (MIS for equity)
    csv_names: tuple[str, ...] = ()   # CSV file name prefixes that map to this symbol
    tick: float = 0.05
    contract: str = "FUT"    # FUT: futures lots · UNITS: single units of the index price, equity MIS rules

    @property
    def is_index(self) -> bool:
        return self.kind == "index"

    @property
    def segment(self) -> str:
        return "futures" if self.is_index else "equity"

    @property
    def display(self) -> str:
        if self.contract == "UNITS":
            return f"{self.symbol} units"
        return f"{self.symbol} FUT" if self.is_index else self.symbol

    def as_dict(self) -> dict:
        return {"symbol": self.symbol, "name": self.name, "kind": self.kind, "lot_size": self.lot_size,
                "margin_pct": self.margin_pct, "tick": self.tick, "contract": self.contract, "display": self.display,
                "segment": self.segment}


@lru_cache(maxsize=1)
def load_universe() -> dict[str, Instrument]:
    cfg = yaml.safe_load((CONFIG_DIR / "instruments.yaml").read_text())
    tick = float(cfg.get("tick_size", 0.05))
    out: dict[str, Instrument] = {}
    for sym, v in cfg["indices"].items():
        out[sym] = Instrument(sym, v["name"], "index", int(v["lot_size"]), float(v["margin_pct"]),
                              tuple(v.get("csv", [sym])), tick)
    lev = float(cfg.get("equity_mis_leverage", 5))
    for sym in cfg.get("equities") or []:
        out[sym] = Instrument(sym, sym, "equity", 1, 100.0 / lev, (sym,), tick)
    return out


def get(symbol: str) -> Instrument:
    u = load_universe()
    if symbol not in u:
        raise KeyError(f"Unknown symbol {symbol!r}. Add it to engine/nselab/conf/instruments.yaml")
    return u[symbol]


CONTRACTS = {
    "FUT": "Futures: 1 lot = lot size × index price, futures margin and charges",
    "UNITS": "Small size: single units at the index price (₹1 a point each), equity intraday margin and charges",
}


def contract(symbol: str, code: str = "FUT") -> Instrument:
    """The instrument as traded under a contract choice. UNITS lets a small account trade the same
    index moves 1 unit at a time, like holding a NIFTY ETF with MIS leverage."""
    ins = get(symbol)
    if code == "UNITS" and ins.is_index:
        lev = float(yaml.safe_load((CONFIG_DIR / "instruments.yaml").read_text()).get("equity_mis_leverage", 5))
        return replace(ins, kind="equity", lot_size=1, margin_pct=100.0 / lev, contract="UNITS")
    return ins


def round_tick(price: float, tick: float = 0.05) -> float:
    return round(round(price / tick) * tick, 2)


def symbol_for_file(stem: str) -> str | None:
    """Map a CSV file name like "NIFTY 50_minute" to a symbol, by the longest matching prefix."""
    name = stem.upper().replace("_", " ")
    best = None
    for ins in load_universe().values():
        for prefix in ins.csv_names:
            if name.startswith(prefix.upper()) and (best is None or len(prefix) > best[1]):
                best = (ins.symbol, len(prefix))
    return best[0] if best else None
