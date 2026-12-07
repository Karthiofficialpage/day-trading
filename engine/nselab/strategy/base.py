"""Strategy interface: a declarative entry/exit rule spec.

A strategy only decides WHEN to enter and in which direction (vectorised `signals`).
How to exit is declared by the rule spec and executed by the backtester through the
simulated broker:
  stop:     fixed % | ATR multiple | opening-range / signal-bar based (strategy supplies `stop_price`)
  target:   R multiple of the initial risk (0 = none)
  trailing: ATR multiple (0 = off)
  time:     flat at the end of each session window, and MIS auto square-off at 15:20
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import ClassVar

import pandas as pd


@dataclass
class Param:
    name: str
    default: float | int | str | bool
    label: str
    min: float | None = None
    max: float | None = None
    step: float | None = None
    options: list[str] | None = None
    group: str | None = None                  # Lab: section the field is shown under
    labels: dict[str, str] | None = None      # Lab: plain-English name for each option
    hint: str | None = None                   # Lab: one line under the field


COMMON_PARAMS = [
    Param("stop_mode", "atr", "Stop type", options=["atr", "percent", "signal"]),
    Param("stop_atr", 1.5, "Stop (ATR ×)", 0.25, 10, 0.25),
    Param("stop_pct", 0.5, "Stop (%)", 0.05, 10, 0.05),
    Param("target_r", 2.0, "Target (R ×, 0 = none)", 0, 20, 0.25),
    Param("trail_atr", 0.0, "Trailing stop (ATR ×, 0 = off)", 0, 10, 0.25),
    Param("max_trades_per_session", 1, "Max trades per session", 1, 50, 1),
    Param("direction", "both", "Direction", options=["both", "long", "short"]),
]


@dataclass
class Strategy:
    key: ClassVar[str] = ""
    name: ClassVar[str] = ""
    description: ClassVar[str] = ""
    params_spec: ClassVar[list[Param]] = []
    default_timeframe: ClassVar[str] = "5m"
    params: dict = field(default_factory=dict)

    def __post_init__(self):
        merged = {p.name: p.default for p in self.all_params()}
        merged.update({k: v for k, v in (self.params or {}).items() if v is not None})
        for p in self.all_params():
            if isinstance(p.default, bool):
                merged[p.name] = bool(merged[p.name])
            elif isinstance(p.default, int):
                merged[p.name] = int(float(merged[p.name]))
            elif isinstance(p.default, float):
                merged[p.name] = float(merged[p.name])
        self.params = merged

    @classmethod
    def all_params(cls) -> list[Param]:
        return list(cls.params_spec) + COMMON_PARAMS

    def p(self, name: str):
        return self.params[name]

    def signals(self, df: pd.DataFrame) -> pd.DataFrame:
        """Given timeframe bars (with 'atr' column added by the engine), return a frame with:
           signal: +1 long / -1 short / 0 none (decided at the bar's CLOSE)
           stop_price: optional strategy-specific stop (used when stop_mode == 'signal')
           plus any indicator columns to plot."""
        raise NotImplementedError

    def plots(self) -> list[str]:
        """Columns from `signals()` to draw on the chart as overlays."""
        return []

    @classmethod
    def describe(cls) -> dict:
        return {
            "key": cls.key, "name": cls.name, "description": cls.description,
            "default_timeframe": cls.default_timeframe,
            "params": [p.__dict__ for p in cls.all_params()],
        }
