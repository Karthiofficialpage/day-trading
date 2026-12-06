#!/bin/bash
# Starts the dashboard at http://localhost:8820 (and opens it; MARKET_LAB_PORT changes the port). If it is already running, just opens it.
cd "$(dirname "$0")"
export MARKET_LAB_PORT=${MARKET_LAB_PORT:-8820}
URL=http://localhost:$MARKET_LAB_PORT
opener=$(command -v open || command -v xdg-open || echo true)
if curl -s -m 2 -o /dev/null "$URL/api/status"; then echo "Already running: $URL"; "$opener" "$URL"; exit 0; fi
[ -x .venv/bin/python ] || { echo "Run ./install.sh first."; exit 1; }
( sleep 4; "$opener" "$URL" ) >/dev/null 2>&1 &
exec .venv/bin/python -u app.py
