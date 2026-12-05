"""Vectorised indicators on a bar DataFrame (ts, open, high, low, close, volume)."""
from __future__ import annotations

import numpy as np
import pandas as pd


def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False).mean()


def sma(s: pd.Series, n: int) -> pd.Series:
    return s.rolling(n).mean()


def atr(df: pd.DataFrame, n: int = 14) -> pd.Series:
    pc = df["close"].shift()
    tr = pd.concat([df["high"] - df["low"], (df["high"] - pc).abs(), (df["low"] - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / n, adjust=False).mean()


def rsi(s: pd.Series, n: int = 14) -> pd.Series:
    d = s.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def vwap(df: pd.DataFrame) -> pd.Series:
    """Daily-anchored VWAP. Indices have no volume, so it falls back to an equal-weight typical price."""
    tp = (df["high"] + df["low"] + df["close"]) / 3
    vol = df["volume"].astype(float)
    day = df["ts"].dt.normalize()
    if vol.sum() == 0:
        vol = pd.Series(1.0, index=df.index)
    pv = (tp * vol).groupby(day).cumsum()
    return pv / vol.groupby(day).cumsum()


def supertrend(df: pd.DataFrame, n: int = 10, mult: float = 3.0) -> tuple[pd.Series, pd.Series]:
    a = atr(df, n).to_numpy()
    hl2 = ((df["high"] + df["low"]) / 2).to_numpy()
    close = df["close"].to_numpy()
    up, dn = hl2 - mult * a, hl2 + mult * a
    st = np.full(len(df), np.nan)
    trend = np.ones(len(df), dtype=int)
    for i in range(1, len(df)):
        if close[i - 1] > up[i - 1]:
            up[i] = max(up[i], up[i - 1])
        if close[i - 1] < dn[i - 1]:
            dn[i] = min(dn[i], dn[i - 1])
        if trend[i - 1] == 1:
            trend[i] = -1 if close[i] < up[i] else 1
        else:
            trend[i] = 1 if close[i] > dn[i] else -1
        st[i] = up[i] if trend[i] == 1 else dn[i]
    return pd.Series(st, index=df.index), pd.Series(trend, index=df.index)


def opening_range(df: pd.DataFrame, minutes: int = 15) -> tuple[pd.Series, pd.Series, pd.Series]:
    """High/low of the first `minutes` of each day; NaN until the range is complete."""
    day = df["ts"].dt.normalize()
    mins = df["ts"].dt.hour * 60 + df["ts"].dt.minute - 555
    in_or = mins < minutes
    hi = df["high"].where(in_or).groupby(day).transform("max")
    lo = df["low"].where(in_or).groupby(day).transform("min")
    done = ~in_or
    return hi.where(done), lo.where(done), done


INDICATORS = {
    "ema": "EMA(close, n)", "sma": "SMA(close, n)", "vwap": "Daily VWAP", "atr": "ATR(n)",
    "rsi": "RSI(n)", "supertrend": "Supertrend(10, 3)",
}


def overlay(df: pd.DataFrame, name: str, n: int | None = None) -> pd.Series:
    """Indicator series for the chart."""
    if name == "ema":
        return ema(df["close"], n or 20)
    if name == "sma":
        return sma(df["close"], n or 20)
    if name == "vwap":
        return vwap(df)
    if name == "atr":
        return atr(df, n or 14)
    if name == "rsi":
        return rsi(df["close"], n or 14)
    if name == "supertrend":
        return supertrend(df)[0]
    raise KeyError(name)
