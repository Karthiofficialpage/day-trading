from .base import Strategy
from .ema_cross import EmaCross
from .orb import OpeningRangeBreakout
from .rsi_reversion import RsiReversion
from .supertrend import SupertrendFlip
from .vwap_pullback import VwapPullback

REGISTRY: dict[str, type[Strategy]] = {
    c.key: c for c in (OpeningRangeBreakout, VwapPullback, EmaCross, SupertrendFlip, RsiReversion)
}


def make(key: str, params: dict | None = None) -> Strategy:
    if key not in REGISTRY:
        raise KeyError(f"unknown strategy {key!r}; choose from {list(REGISTRY)}")
    return REGISTRY[key](params=params or {})
