"""Intraday session windows (e.g. "09:15-11:15,12:15-14:15") and resampling."""
from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from .nse_calendar import CLOSE_MIN, OPEN_MIN


@dataclass(frozen=True)
class Session:
    name: str
    start: int  # minute of day, inclusive (bar start time)
    end: int    # minute of day, exclusive

    def contains(self, minute: int) -> bool:
        return self.start <= minute < self.end

    @property
    def label(self) -> str:
        return f"{self.start // 60:02d}:{self.start % 60:02d}-{self.end // 60:02d}:{self.end % 60:02d}"


def _hm(s: str) -> int:
    h, m = s.strip().split(":")
    return int(h) * 60 + int(m)


def parse_sessions(spec: str | list[str] | None) -> list[Session]:
    """"09:15-11:15,12:15-14:15" -> [Session('S1', 555, 675), Session('S2', 735, 855)].
    Empty/None/"all" means the whole market day."""
    if not spec or (isinstance(spec, str) and spec.strip().lower() in ("", "all", "full")):
        return [Session("Full day", OPEN_MIN, CLOSE_MIN)]
    parts = spec.split(",") if isinstance(spec, str) else spec
    out = []
    for i, p in enumerate(x for x in parts if x.strip()):
        a, b = p.split("-")
        s, e = _hm(a), _hm(b)
        if not (OPEN_MIN <= s < e <= CLOSE_MIN):
            raise ValueError(f"Session {p!r} must be inside 09:15-15:30 and start before it ends")
        out.append(Session(f"S{i + 1}", s, e))
    out.sort(key=lambda x: x.start)
    for a, b in zip(out, out[1:]):
        if b.start < a.end:
            raise ValueError("Sessions overlap")
    return out


def session_index(sessions: list[Session], minute: int) -> int | None:
    for i, s in enumerate(sessions):
        if s.contains(minute):
            return i
    return None


TIMEFRAMES = {"1m": 1, "3m": 3, "5m": 5, "10m": 10, "15m": 15, "30m": 30, "1h": 60}


def resample(df: pd.DataFrame, minutes: int) -> pd.DataFrame:
    """Resample 1-minute bars (ts = candle start, naive IST) to N-minute bars anchored at 09:15.
    Returns columns ts, open, high, low, close, volume, end_ts (start of the last 1m bar in it)."""
    if minutes == 1 or df.empty:
        out = df.copy()
        out["end_ts"] = out["ts"]
        return out
    d = df.copy()
    mod = d["ts"].dt.hour * 60 + d["ts"].dt.minute - OPEN_MIN
    bucket = (mod // minutes) * minutes + OPEN_MIN
    d["bucket"] = d["ts"].dt.normalize() + pd.to_timedelta(bucket, unit="m")
    g = d.groupby("bucket", sort=True)
    out = pd.DataFrame({
        "ts": g["ts"].first().index,
        "open": g["open"].first().values,
        "high": g["high"].max().values,
        "low": g["low"].min().values,
        "close": g["close"].last().values,
        "volume": g["volume"].sum().values,
        "end_ts": g["ts"].last().values,
    })
    return out.reset_index(drop=True)


def resample_daily(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty:
        return df
    g = df.groupby(df["ts"].dt.normalize(), sort=True)
    return pd.DataFrame({
        "ts": g["ts"].first().index,
        "open": g["open"].first().values,
        "high": g["high"].max().values,
        "low": g["low"].min().values,
        "close": g["close"].last().values,
        "volume": g["volume"].sum().values,
    })
