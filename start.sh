#!/usr/bin/env bash
# One-click start for macOS / Linux: installs what is missing, starts engine + web UI, opens the browser.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"

# First free TCP port at or above $1 (so double-clicking works even if another app uses the default).
free_port() {
  local p=$1
  while (echo >"/dev/tcp/127.0.0.1/$p") >/dev/null 2>&1; do p=$((p + 1)); done
  echo "$p"
}
ENGINE_PORT="${ENGINE_PORT:-$(free_port 8765)}"
WEB_PORT="${WEB_PORT:-$(free_port 3210)}"

say() { printf '\033[1;34m[nselab]\033[0m %s\n' "$*"; }

# 0) Already running? (double-clicked twice) -> just open it.
mkdir -p .run
LOCK=web/.next/dev/lock
if [ -f "$LOCK" ]; then
  WPID=$(sed -E 's/.*"pid":([0-9]+).*/\1/' "$LOCK")
  WURL=$(sed -E 's/.*"appUrl":"([^"]+)".*/\1/' "$LOCK")
  if [ -n "$WPID" ] && kill -0 "$WPID" 2>/dev/null; then
    [ -f .run/ports ] && . ./.run/ports
    if [ -n "${RUN_ENGINE_PORT:-}" ] && ! curl -s -o /dev/null "http://localhost:$RUN_ENGINE_PORT/health"; then
      say "Restarting the engine on port $RUN_ENGINE_PORT ..."
      (cd engine && nohup uv run uvicorn nselab.api:app --host 127.0.0.1 --port "$RUN_ENGINE_PORT" --log-level warning >/dev/null 2>&1 &)
      sleep 3
    fi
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
fi

# 4) run
cleanup() {
  say "Stopping ..."
  kill "${ENGINE_PID:-}" "${WEB_PID:-}" 2>/dev/null || true
  pkill -f "nselab.api:app --host 127.0.0.1 --port $ENGINE_PORT" 2>/dev/null || true
  pkill -f "next dev -p $WEB_PORT" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

printf 'RUN_ENGINE_PORT=%s\nRUN_WEB_PORT=%s\n' "$ENGINE_PORT" "$WEB_PORT" > .run/ports
say "Starting engine on http://localhost:$ENGINE_PORT"
(cd engine && uv run uvicorn nselab.api:app --host 127.0.0.1 --port "$ENGINE_PORT" --log-level warning) &
ENGINE_PID=$!

say "Starting web UI on http://localhost:$WEB_PORT"
(cd web && NEXT_PUBLIC_ENGINE_URL="http://localhost:$ENGINE_PORT" npx next dev -p "$WEB_PORT") &
WEB_PID=$!

for _ in $(seq 1 120); do
  if curl -s -o /dev/null "http://localhost:$WEB_PORT"; then break; fi
  sleep 1
done
URL="http://localhost:$WEB_PORT"
if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; fi
say "Running. Open $URL . Press Ctrl+C (or close this window) to stop."
wait
