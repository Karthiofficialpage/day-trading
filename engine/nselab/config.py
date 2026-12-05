"""Paths and settings shared by the engine. Everything is local; no login."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]          # repo root (day-trading/)
ENGINE_DIR = ROOT / "engine"
DATA_DIR = Path(os.environ.get("NSELAB_DATA_DIR", ROOT / "data"))
BARS_DIR = DATA_DIR / "bars"
RUNS_DIR = DATA_DIR / "runs"
CACHE_DIR = DATA_DIR / "cache"
CONFIG_DIR = Path(__file__).resolve().parent / "conf"

load_dotenv(ROOT / ".env")


for _d in (BARS_DIR, RUNS_DIR, CACHE_DIR):
    _d.mkdir(parents=True, exist_ok=True)
