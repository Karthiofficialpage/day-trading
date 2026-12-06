#!/usr/bin/env bash
# Started by the repo's start.sh: get Market Lab ready (first run only) and serve it on $MARKET_LAB_PORT (8820).
# First run: its own .venv via uv, then ~5 years of daily prices and the swing backtest (5-20 minutes).
set -euo pipefail
cd "$(dirname "$0")"
export MARKET_LAB_PORT="${MARKET_LAB_PORT:-8820}"
PY="$(pwd)/.venv/bin/python"
if [ ! -x "$PY" ]; then
  echo "[market-lab] Setting up its Python environment ..."
  uv venv --quiet --python 3.12 .venv
  uv pip install --quiet --python "$PY" -r requirements.txt
fi
if [ ! -f data/swing_summary.json ]; then
  echo "[market-lab] First run: downloading daily prices and running the backtest (5-20 min) ..."
  mkdir -p data
  "$PY" -m lab.setup
fi
exec "$PY" -u app.py
