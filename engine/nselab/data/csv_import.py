"""Import 1-minute bars from CSV files. This is the only data source for now (no APIs).

Two kinds of file, both dropped into data/ (or uploaded on the Data page):

  Our CSV          named after the instrument, e.g. "NIFTY 50_minute.csv".
                   Columns: date/timestamp (or date + time), open, high, low, close, volume. Timestamps in IST.
  TradingView      "Export chart data…" from a 1-minute chart, e.g. "NSE_NIFTY, 1_8f2c1.csv" (kept in
                   data/tradingview/). Columns: time (UNIX seconds or ISO with offset), open, high, low,
                   close, plus any indicator columns, which are ignored.

A symbol is always rebuilt from all its files in the same order: our CSVs first, then TradingView exports
oldest first. Each TradingView day replaces that whole day, so TradingView wins wherever it has data and
our CSV fills the rest.
"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

import pandas as pd

from .. import instruments
from ..config import CACHE_DIR, DATA_DIR
from .store import BARS_DIR, load_bars, save_bars

ALIASES = {
    "ts": ["ts", "timestamp", "datetime", "date_time", "time"],
    "open": ["open", "o"], "high": ["high", "h"], "low": ["low", "l"], "close": ["close", "c", "ltp"],
    "volume": ["volume", "vol", "v"],
}
STATE = CACHE_DIR / "csv_imports.json"
TV_DIR = "tradingview"
SRC_CSV, SRC_TV = "csv", "tradingview"


def _header(path: str | Path) -> list[str]:
    with open(path, encoding="utf-8-sig") as f:
        return [c.strip().lower() for c in f.readline().split(",")]


def is_tradingview(path: str | Path) -> bool:
    """TradingView's export: a "time" column first, then open/high/low/close, and no "date" column."""
    h = _header(path)
    return bool(h) and h[0] == "time" and "date" not in h and all(k in h for k in ("open", "high", "low", "close"))


def read_tradingview(path: str | Path) -> pd.DataFrame:
    raw = pd.read_csv(path, encoding="utf-8-sig")
    cols = {c.lower().strip(): c for c in raw.columns}
    t = raw[cols["time"]]
    if pd.api.types.is_numeric_dtype(t):
        ts = pd.to_datetime(t, unit="s", utc=True)                     # UNIX seconds, UTC
    else:
        ts = pd.to_datetime(t, utc=True, format="ISO8601")             # ISO with offset, e.g. +05:30
    out = pd.DataFrame({"ts": ts.dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)})
    for k in ("open", "high", "low", "close"):
        out[k] = pd.to_numeric(raw[cols[k]], errors="coerce")
    out["volume"] = pd.to_numeric(raw[cols["volume"]], errors="coerce").fillna(0) if "volume" in cols else 0
    out = out.dropna(subset=["open", "high", "low", "close"])
    if len(out) > 2:
        step = out["ts"].diff().dropna().dt.total_seconds()
        same_day = step[step < 6 * 3600]
        if not same_day.empty and same_day.median() != 60:
            raise ValueError(f"This export has {int(same_day.median() // 60)}-minute candles. Export from a 1-minute chart.")
    return out


def read_csv(path: str | Path) -> pd.DataFrame:
    if is_tradingview(path):
        return read_tradingview(path)
    raw = pd.read_csv(path)
    cols = {c.lower().strip(): c for c in raw.columns}
    out = pd.DataFrame()
    if "date" in cols and "time" in cols and not any(a in cols for a in ("timestamp", "datetime")):
        out["ts"] = pd.to_datetime(raw[cols["date"]].astype(str) + " " + raw[cols["time"]].astype(str))
    else:
        src = next((cols[a] for a in ALIASES["ts"] + ["date"] if a in cols), None)
        if src is None:
            raise ValueError("CSV needs a date/timestamp column (or date + time)")
        out["ts"] = pd.to_datetime(raw[src])
    for k in ("open", "high", "low", "close", "volume"):
        src = next((cols[a] for a in ALIASES[k] if a in cols), None)
        if src is None and k != "volume":
            raise ValueError(f"CSV is missing a {k} column")
        out[k] = raw[src] if src else 0
    return out


def symbol_for(path: Path) -> str | None:
    """Our files by name prefix; TradingView names start with the exchange ("NSE_NIFTY, 1")."""
    stem = re.sub(r"^(NSE|BSE|NSE_DLY)[_:\s]+", "", path.stem, flags=re.I)
    return instruments.symbol_for_file(stem)


def import_csv(symbol: str, path: str | Path, replace: bool = False) -> int:
    if replace:
        d = BARS_DIR / symbol
        if d.exists():
            for f in d.iterdir():
                f.unlink()
    return save_bars(symbol, read_csv(path), SRC_CSV)


def apply_tradingview(symbol: str, path: str | Path) -> dict:
    """Lay one TradingView export over the stored bars, day by day. Returns what changed."""
    df = read_tradingview(path)
    if df.empty:
        return {"days": 0, "bars": 0, "new_days": 0, "replaced_days": 0, "opening_differs": 0, "max_opening_diff": 0.0}
    days = sorted(df["ts"].dt.date.unique())
    old = load_bars(symbol, days[0], days[-1])
    old_days = set(old["ts"].dt.date) if not old.empty else set()
    diffs = []
    if not old.empty:
        def first(x):                                     # each day's 09:15 candle
            y = x[x["ts"].dt.hour * 60 + x["ts"].dt.minute == 555]
            return y.set_index(y["ts"].dt.date)
        a, b = first(old), first(df)
        both = a.index.intersection(b.index)
        for d in both:
            diffs.append(max(abs(float(a.loc[d, k]) - float(b.loc[d, k])) for k in ("open", "high", "low", "close")))
    save_bars(symbol, df, SRC_TV, replace_days=True)
    return {"days": len(days), "bars": len(df), "first": days[0].isoformat(), "last": days[-1].isoformat(),
            "new_days": sum(1 for d in days if d not in old_days), "replaced_days": sum(1 for d in days if d in old_days),
            "opening_differs": sum(1 for x in diffs if x >= 0.05), "max_opening_diff": round(max(diffs, default=0.0), 2)}


def _state() -> dict:
    return json.loads(STATE.read_text()) if STATE.exists() else {}


def _files() -> list[Path]:
    return sorted(DATA_DIR.glob("*.csv")) + sorted((DATA_DIR / TV_DIR).glob("*.csv"))


def _key(f: Path) -> str:
    return str(f.relative_to(DATA_DIR))


def folder_files() -> list[dict]:
    """CSV files in data/ (and data/tradingview/) and the symbol each one maps to."""
    st = _state()
    out = []
    for f in _files():
        m = f.stat()
        k = _key(f)
        out.append({"file": k, "symbol": symbol_for(f), "kind": SRC_TV if is_tradingview(f) else SRC_CSV,
                    "size": m.st_size, "modified": m.st_mtime, "imported": st.get(k, {}).get("mtime") == m.st_mtime,
                    "rows": st.get(k, {}).get("rows"), "summary": st.get(k, {}).get("summary")})
    return out


def rebuild(symbol: str, files: list[dict], progress=None) -> dict:
    """All of a symbol's files, in order: our CSVs replace everything, then TradingView exports
    (oldest first) replace the days they cover."""
    st = _state()
    ours = [x for x in files if x["kind"] == SRC_CSV]
    tv = sorted((x for x in files if x["kind"] == SRC_TV), key=lambda x: x["modified"])
    d = BARS_DIR / symbol
    if d.exists():
        for f in d.iterdir():
            f.unlink()
    done = {}
    for i, x in enumerate(ours + tv):
        if progress:
            progress(i, len(ours) + len(tv), f"Importing {x['file']}")
        path = DATA_DIR / x["file"]
        if x["kind"] == SRC_TV:
            summary = apply_tradingview(symbol, path)
            n = summary.get("bars", 0)
        else:
            n, summary = save_bars(symbol, read_csv(path), SRC_CSV), None
        st[x["file"]] = {"mtime": x["modified"], "rows": n, "symbol": symbol, "summary": summary}
        STATE.write_text(json.dumps(st, indent=1))
        done[x["file"]] = n
    return done


def import_folder(force: bool = False, progress=None) -> dict:
    """Rebuild every symbol that has a new or changed file in data/."""
    files = [x for x in folder_files() if x["symbol"]]
    done = {}
    for sym in sorted({x["symbol"] for x in files}):
        mine = [x for x in files if x["symbol"] == sym]
        if force or any(not x["imported"] for x in mine):
            done.update(rebuild(sym, mine, progress))
    return done


def save_tradingview_upload(symbol: str, src: str | Path, name: str) -> Path:
    """Keep an uploaded TradingView export in data/tradingview/ so later rebuilds include it."""
    if not is_tradingview(src):
        raise ValueError("Not a TradingView export: the first column should be \"time\".")
    read_tradingview(src)                                   # checks the candle size before keeping it
    folder = DATA_DIR / TV_DIR
    folder.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^\w,. -]+", "_", Path(name).stem).strip() or "export"
    if symbol_for(Path(safe)) != symbol:
        safe = f"NSE_{symbol}, {safe}"
    dest = folder / f"{safe}.csv"
    shutil.copyfile(src, dest)
    return dest


def import_tradingview_upload(symbol: str, src: str | Path, name: str) -> dict:
    """Upload: keep the file, then lay it over the stored bars (it is the newest, so it goes last)."""
    dest = save_tradingview_upload(symbol, src, name)
    summary = apply_tradingview(symbol, dest)
    st = _state()
    st[_key(dest)] = {"mtime": dest.stat().st_mtime, "rows": summary["bars"], "symbol": symbol, "summary": summary}
    STATE.write_text(json.dumps(st, indent=1))
    return {"file": _key(dest), **summary}
