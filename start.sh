#!/usr/bin/env bash
# One-click start for macOS / Linux: installs what is missing, builds the web UI (only when the code
# changed), starts engine + web UI (production build, not the dev server), opens the browser.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"

# First free TCP port at or above $1 (so double-clicking works even if another app uses the default).
free_port() {
  local p=$1
  while (echo >"/dev/tcp/127.0.0.1/$p") >/dev/null 2>&1; do p=$((p + 1)); done
  echo "$p"
}
# The engine's address is built into the web app, so keep last build's engine port when it is free.
LAST_ENGINE=$(cat web/.next/nselab-engine-port 2>/dev/null || echo 8765)
ENGINE_PORT="${ENGINE_PORT:-$(free_port "$LAST_ENGINE")}"
WEB_PORT="${WEB_PORT:-$(free_port 3210)}"

say() { printf '\033[1;34m[nselab]\033[0m %s\n' "$*"; }

# TradingView extension (tv-extension/dist, loaded once in chrome://extensions): rebuilt on every start, it
# takes a second. A loaded copy notices the new build within a minute and reloads itself.
build_extension() {
  (cd web && node scripts/build-extension.mjs) || say "TradingView extension build failed (see above); the apps still start."
}

# Market Lab (market-lab/, a second app): always on 8820, the address the top bar links to.
MARKET_PORT=8820
market_up() { curl -s -m 2 -o /dev/null "http://localhost:$MARKET_PORT/api/status"; }
market_detached() {   # start it on its own (the main apps are already running in another window)
  market_up && return 0
  say "Starting Market Lab on http://localhost:$MARKET_PORT (log: .run/market-lab.log)"
  (cd market-lab && MARKET_LAB_PORT=$MARKET_PORT nohup ./serve.sh >"$ROOT/.run/market-lab.log" 2>&1 &)
}

# 0) Already running? (double-clicked twice) -> just open it.
mkdir -p .run
if [ -f .run/web.pid ] && [ -f .run/ports ]; then
  WPID=$(cat .run/web.pid)
  . ./.run/ports
  if [ -n "$WPID" ] && kill -0 "$WPID" 2>/dev/null && curl -s -o /dev/null "http://localhost:$RUN_WEB_PORT"; then
    # the code changed since that build: stop it (its start.sh cleans up both servers) and start fresh
    rc=0; (cd web && node scripts/build-if-needed.mjs "$RUN_ENGINE_PORT" --check) || rc=$?
    if [ "$rc" = 10 ]; then
      say "Restarting with a fresh build ..."
      OWNER=$(ps -o ppid= -p "$WPID" | tr -d ' ')
      if [ -n "$OWNER" ] && ps -o command= -p "$OWNER" | grep -q "start.sh"; then kill "$OWNER" 2>/dev/null || true; fi
      kill "$WPID" 2>/dev/null || true
      pkill -f "next start -p $RUN_WEB_PORT" 2>/dev/null || true
      pkill -f "nselab.api:app --host 127.0.0.1 --port $RUN_ENGINE_PORT" 2>/dev/null || true
      for _ in $(seq 1 20); do
        (echo >"/dev/tcp/127.0.0.1/$RUN_WEB_PORT") >/dev/null 2>&1 || (echo >"/dev/tcp/127.0.0.1/$RUN_ENGINE_PORT") >/dev/null 2>&1 || break
        sleep 0.5
      done
      rm -f .run/web.pid
      ENGINE_PORT=$(free_port "$RUN_ENGINE_PORT")
      WEB_PORT=$(free_port "$RUN_WEB_PORT")
    fi
  fi
fi
if [ -f .run/web.pid ] && [ -f .run/ports ]; then
  WPID=$(cat .run/web.pid)
  . ./.run/ports
  if [ -n "$WPID" ] && kill -0 "$WPID" 2>/dev/null && curl -s -o /dev/null "http://localhost:$RUN_WEB_PORT"; then
    if ! curl -s -o /dev/null "http://localhost:$RUN_ENGINE_PORT/health"; then
      say "Restarting the engine on port $RUN_ENGINE_PORT ..."
      (cd engine && nohup uv run uvicorn nselab.api:app --host 127.0.0.1 --port "$RUN_ENGINE_PORT" --log-level warning >/dev/null 2>&1 &)
      sleep 3
    fi
    market_detached
    build_extension
    WURL="http://localhost:$RUN_WEB_PORT"
    say "Already running. Opening $WURL"
    if command -v open >/dev/null 2>&1; then open "$WURL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$WURL"; fi
    exit 0
  fi
fi

# 1) uv (Python manager)
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  say "Installing uv (Python package manager) from astral.sh ..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

# 2) Node.js
if ! command -v npm >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    say "Installing Node.js with Homebrew ..."
    brew install node
  else
    say "Node.js is missing. Install the LTS version from https://nodejs.org and run this again."
    read -r -p "Press Enter to close" _; exit 1
  fi
fi

# 3) dependencies
say "Python dependencies ..."
(cd engine && uv sync --quiet)
if [ ! -d web/node_modules ] || [ web/package.json -nt web/node_modules ]; then
  say "Web dependencies (first run takes a minute) ..."
  (cd web && npm install --no-audit --no-fund)
  touch web/node_modules   # so the next start knows the packages are current
fi

# 4) production build of the web UI (skipped when nothing changed since the last one)
(cd web && node scripts/build-if-needed.mjs "$ENGINE_PORT") || { say "Web build failed (see above)."; read -r -p "Press Enter to close" _; exit 1; }
build_extension

# 5) run
cleanup() {
  say "Stopping ..."
  kill "${ENGINE_PID:-}" "${WEB_PID:-}" 2>/dev/null || true
  pkill -f "nselab.api:app --host 127.0.0.1 --port $ENGINE_PORT" 2>/dev/null || true
  pkill -f "next start -p $WEB_PORT" 2>/dev/null || true
  # Market Lab: serve.sh execs into the server, so MARKET_PID is the server (or, on a first run, the shell
  # whose child is still downloading data): stop it and its children.
  if [ -n "${MARKET_PID:-}" ]; then pkill -P "$MARKET_PID" 2>/dev/null || true; kill "$MARKET_PID" 2>/dev/null || true; fi
  rm -f .run/web.pid
}
trap cleanup EXIT INT TERM

printf 'RUN_ENGINE_PORT=%s\nRUN_WEB_PORT=%s\n' "$ENGINE_PORT" "$WEB_PORT" > .run/ports
say "Starting engine on http://localhost:$ENGINE_PORT"
(cd engine && uv run uvicorn nselab.api:app --host 127.0.0.1 --port "$ENGINE_PORT" --log-level warning) &
ENGINE_PID=$!

say "Starting web UI on http://localhost:$WEB_PORT"
(cd web && exec npx next start -p "$WEB_PORT") &
WEB_PID=$!
echo "$WEB_PID" > .run/web.pid

# Market Lab: started here (and stopped with this window) unless it is already running
if market_up; then
  say "Market Lab is already running on http://localhost:$MARKET_PORT"
elif command -v uv >/dev/null 2>&1; then
  say "Starting Market Lab on http://localhost:$MARKET_PORT (first run downloads its data: 5-20 min; log: .run/market-lab.log)"
  (cd market-lab && MARKET_LAB_PORT=$MARKET_PORT exec ./serve.sh >"$ROOT/.run/market-lab.log" 2>&1) &
  MARKET_PID=$!
fi

for _ in $(seq 1 120); do
  if curl -s -o /dev/null "http://localhost:$WEB_PORT"; then break; fi
  sleep 1
done
URL="http://localhost:$WEB_PORT"
if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; fi
say "Running. Open $URL (Market Lab: http://localhost:$MARKET_PORT). Press Ctrl+C (or close this window) to stop."
wait
