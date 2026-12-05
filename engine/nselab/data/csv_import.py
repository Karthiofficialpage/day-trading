"""Import 1-minute bars from CSV files. This is the only data source for now (no APIs).

Drop files into the data/ folder, named after the instrument, e.g. "NIFTY 50_minute.csv".
Columns: date/timestamp (or date + time), open, high, low, close, volume. Timestamps in IST.
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from .. import instruments
from ..config import CACHE_DIR, DATA_DIR
from .store import BARS_DIR, save_bars

ALIASES = {
    "ts": ["ts", "timestamp", "datetime", "date_time", "time"],
    "open": ["open", "o"], "high": ["high", "h"], "low": ["low", "l"], "close": ["close", "c", "ltp"],
    "volume": ["volume", "vol", "v"],
}
STATE = CACHE_DIR / "csv_imports.json"


def read_csv(path: str | Path) -> pd.DataFrame:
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


def import_csv(symbol: str, path: str | Path, replace: bool = False) -> int:
    if replace:
        d = BARS_DIR / symbol
        if d.exists():
            for f in d.iterdir():
                f.unlink()
    return save_bars(symbol, read_csv(path), "csv")


def _state() -> dict:
    return json.loads(STATE.read_text()) if STATE.exists() else {}


def folder_files() -> list[dict]:
    """CSV files in data/ and the symbol each one maps to."""
    st = _state()
    out = []
    for f in sorted(DATA_DIR.glob("*.csv")):
        m = f.stat()
        out.append({"file": f.name, "symbol": instruments.symbol_for_file(f.stem), "size": m.st_size,
                    "modified": m.st_mtime, "imported": st.get(f.name, {}).get("mtime") == m.st_mtime,
                    "rows": st.get(f.name, {}).get("rows")})
    return out


def import_folder(force: bool = False, progress=None) -> dict:
    """Import every new or changed CSV in data/. Each file fully replaces that symbol's bars."""
    st = _state()
    files = [x for x in folder_files() if x["symbol"] and (force or not x["imported"])]
    done = {}
    for i, x in enumerate(files):
        if progress:
            progress(i, len(files), f"Importing {x['file']}")
        n = import_csv(x["symbol"], DATA_DIR / x["file"], replace=True)
        st[x["file"]] = {"mtime": x["modified"], "rows": n, "symbol": x["symbol"]}
        STATE.write_text(json.dumps(st, indent=1))
        done[x["file"]] = n
    return done
