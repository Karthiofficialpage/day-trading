#!/usr/bin/env bash
# One-click start for macOS / Linux: installs what is missing, starts engine + web UI, opens the browser.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
ENGINE_PORT="${ENGINE_PORT:-8765}"
WEB_PORT="${WEB_PORT:-3210}"

say() { printf '\033[1;34m[nselab]\033[0m %s\n' "$*"; }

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
cleanup() { say "Stopping ..."; kill "${ENGINE_PID:-}" "${WEB_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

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
