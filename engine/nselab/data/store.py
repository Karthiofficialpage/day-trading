"""Local bar store: Parquet files per symbol per month, queried with DuckDB.

data/bars/<SYMBOL>/<YYYY-MM>.parquet  columns: ts (naive IST, candle start), open, high, low, close, volume, oi
data/bars/<SYMBOL>/_meta.json         {"months": {"2026-11": "csv"}}
"""
from __future__ import annotations

import datetime as dt
import json
import threading
from pathlib import Path

import duckdb
import pandas as pd

from ..config import BARS_DIR
from ..nse_calendar import CLOSE_MIN, OPEN_MIN, is_trading_day

COLS = ["ts", "open", "high", "low", "close", "volume", "oi"]
_lock = threading.Lock()


def _sym_dir(symbol: str) -> Path:
    return BARS_DIR / symbol


def _meta_path(symbol: str) -> Path:
    return _sym_dir(symbol) / "_meta.json"


def read_meta(symbol: str) -> dict:
    p = _meta_path(symbol)
    return json.loads(p.read_text()) if p.exists() else {"months": {}}


def _write_meta(symbol: str, meta: dict) -> None:
    _meta_path(symbol).write_text(json.dumps(meta, indent=1, sort_keys=True))


def normalize(df: pd.DataFrame) -> pd.DataFrame:
    """Coerce to COLS, naive IST timestamps, market minutes only, sorted, de-duplicated."""
    d = df.copy()
    if "oi" not in d:
        d["oi"] = 0
    d = d[COLS]
    ts = pd.to_datetime(d["ts"])
    if getattr(ts.dt, "tz", None) is not None:
        ts = ts.dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    d["ts"] = ts.dt.floor("min")
    m = d["ts"].dt.hour * 60 + d["ts"].dt.minute
    d = d[(m >= OPEN_MIN) & (m < CLOSE_MIN)]
    for c in ("open", "high", "low", "close"):
        d[c] = d[c].astype("float64").round(2)
    d["volume"] = d["volume"].fillna(0).astype("int64")
    d["oi"] = d["oi"].fillna(0).astype("int64")
    d = d.dropna(subset=["open", "high", "low", "close"])
    return d.drop_duplicates("ts", keep="last").sort_values("ts").reset_index(drop=True)


def save_bars(symbol: str, df: pd.DataFrame, source: str, replace_days: bool = False) -> int:
    """Merge bars into monthly files. Real data replaces synthetic data month by month.
    replace_days: every day in `df` replaces that whole day already stored (one source per day, so the
    opening candles and the close always come from the same feed)."""
    if df.empty:
        return 0
    d = normalize(df)
    sd = _sym_dir(symbol)
    sd.mkdir(parents=True, exist_ok=True)
    with _lock:
        meta = read_meta(symbol)
        if replace_days:
            ds = meta.setdefault("day_source", {})
            for day in d["ts"].dt.date.unique():
                ds[day.isoformat()] = source
        for month, part in d.groupby(d["ts"].dt.strftime("%Y-%m")):
            f = sd / f"{month}.parquet"
            old_src = meta["months"].get(month)
            if f.exists():
                if source == "synthetic" and old_src not in (None, "synthetic"):
                    continue  # never overwrite real data with synthetic data
                if not (old_src == "synthetic" and source != "synthetic"):
                    old = pd.read_parquet(f)
                    if replace_days:
                        old = old[~old["ts"].dt.date.isin(set(part["ts"].dt.date))]
                    part = pd.concat([old, part]).drop_duplicates("ts", keep="last").sort_values("ts")
            part.reset_index(drop=True).to_parquet(f, index=False)
            meta["months"][month] = source if old_src in (None, "synthetic", source) else "mixed"
        _write_meta(symbol, meta)
    return len(d)


def symbols_with_data() -> list[str]:
    return sorted(p.name for p in BARS_DIR.iterdir() if p.is_dir() and any(p.glob("*.parquet")))


def load_bars(symbol: str, start: dt.date | str | None = None, end: dt.date | str | None = None) -> pd.DataFrame:
    sd = _sym_dir(symbol)
    files = sorted(sd.glob("*.parquet"))
    if start:
        s = str(start)[:7]
        files = [f for f in files if f.stem >= s]
    if end:
        e = str(end)[:7]
        files = [f for f in files if f.stem <= e]
    if not files:
        return pd.DataFrame(columns=COLS)
    q = "SELECT * FROM read_parquet(?) WHERE 1=1"
    params: list = [[str(f) for f in files]]
    if start:
        q += " AND ts >= ?"
        params.append(pd.Timestamp(str(start)).to_pydatetime())
    if end:
        q += " AND ts < ?"
        params.append((pd.Timestamp(str(end)) + pd.Timedelta(days=1)).to_pydatetime())
    q += " ORDER BY ts"
    with duckdb.connect() as con:
        return con.execute(q, params).df()


def coverage(symbol: str) -> dict:
    """Bars per day, data source per month, first/last day."""
    sd = _sym_dir(symbol)
    files = sorted(sd.glob("*.parquet"))
    if not files:
        return {"symbol": symbol, "days": {}, "months": {}, "first": None, "last": None}
    with duckdb.connect() as con:
        rows = con.execute(
            "SELECT CAST(ts AS DATE) d, COUNT(*) n FROM read_parquet(?) GROUP BY 1 ORDER BY 1",
            [[str(f) for f in files]],
        ).fetchall()
    days = {r[0].isoformat(): int(r[1]) for r in rows}
    return {
        "symbol": symbol,
        "days": days,
        "months": read_meta(symbol)["months"],
        "first": rows[0][0].isoformat() if rows else None,
        "last": rows[-1][0].isoformat() if rows else None,
    }


def gap_report(symbol: str, start: str, end: str) -> dict:
    """Trading days in range that are missing or have fewer than 375 one-minute bars."""
    from ..nse_calendar import trading_days
    cov = coverage(symbol)["days"]
    missing, partial, extra = [], {}, []
    for d in trading_days(start, end):
        n = cov.get(d.isoformat(), 0)
        if n == 0:
            missing.append(d.isoformat())
        elif n < 375:
            partial[d.isoformat()] = n
    for d in cov:
        if start <= d <= end and not is_trading_day(d):
            extra.append(d)  # special sessions (e.g. Muhurat trading, Budget Sunday)
    return {"symbol": symbol, "missing": missing, "partial": partial, "special_sessions": extra}
