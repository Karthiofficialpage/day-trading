"""Read-only probe of a Zerodha Kite Connect app: can it give us NIFTY 50 one-minute candles?

It places no orders and writes nothing to the bar store. It only:
  1. logs in (Kite's daily login: browser -> request_token -> access_token),
  2. reads your profile (works on every plan),
  3. looks up the NIFTY 50 instrument token,
  4. asks for a quote (needs the paid Connect plan),
  5. asks for one day of 1-minute candles (needs the paid Connect plan),
  6. compares that day with the same day in our CSV store, if we have it.

Setup, once:
  - developers.kite.trade -> create an app. Redirect URL: http://127.0.0.1:8766/kite/callback
  - put the app's key and secret in day-trading/.env (git-ignored):
        KITE_API_KEY=...
        KITE_API_SECRET=...

Run:  cd engine && uv run python -m nselab.data.kite_probe [--day 2026-12-04]

The access token lasts until about 6 AM the next day; it is cached in data/cache/kite_session.json.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import http.server
import json
import os
import threading
import urllib.parse
import webbrowser

import httpx
import pandas as pd

from ..config import CACHE_DIR

API = "https://api.kite.trade"
LOGIN = "https://kite.zerodha.com/connect/login?v=3&api_key={key}"
CALLBACK_PORT = 8766
SESSION = CACHE_DIR / "kite_session.json"
NIFTY_TOKEN_FALLBACK = 256265  # NSE:NIFTY 50, stable for years; we still look it up


def _ok(msg: str) -> None:
    print(f"  [ok]   {msg}")


def _no(msg: str) -> None:
    print(f"  [no]   {msg}")


def _wait_for_request_token(key: str) -> str:
    """Open the Kite login page and catch the redirect on 127.0.0.1; fall back to pasting the URL."""
    got: dict[str, str] = {}

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if "request_token" in q:
                got["t"] = q["request_token"][0]
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"Logged in. You can close this tab and go back to the terminal.")

        def log_message(self, *a):
            pass

    try:
        srv = http.server.HTTPServer(("127.0.0.1", CALLBACK_PORT), H)
    except OSError:
        srv = None
    url = LOGIN.format(key=key)
    print(f"\n  Log in to Kite in the browser that opens (or open this yourself):\n  {url}\n")
    webbrowser.open(url)
    if srv:
        t = threading.Thread(target=srv.handle_request, daemon=True)
        t.start()
        t.join(timeout=180)
        srv.server_close()
    if "t" not in got:
        pasted = input("  Paste the full URL you were redirected to (or just the request_token): ").strip()
        q = urllib.parse.parse_qs(urllib.parse.urlparse(pasted).query)
        got["t"] = q["request_token"][0] if "request_token" in q else pasted
    return got["t"]


def _session(key: str, secret: str, fresh: bool) -> str:
    if SESSION.exists() and not fresh:
        s = json.loads(SESSION.read_text())
        if s.get("api_key") == key and s.get("date") == dt.date.today().isoformat():
            return s["access_token"]
    rt = _wait_for_request_token(key)
    checksum = hashlib.sha256(f"{key}{rt}{secret}".encode()).hexdigest()
    r = httpx.post(f"{API}/session/token", headers={"X-Kite-Version": "3"},
                   data={"api_key": key, "request_token": rt, "checksum": checksum}, timeout=20)
    body = r.json()
    if r.status_code != 200:
        raise SystemExit(f"  Login failed: {body.get('error_type')} {body.get('message')}")
    tok = body["data"]["access_token"]
    SESSION.write_text(json.dumps({"api_key": key, "access_token": tok, "date": dt.date.today().isoformat()}))
    os.chmod(SESSION, 0o600)
    return tok


def _get(c: httpx.Client, path: str, **params):
    r = c.get(f"{API}{path}", params=params)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def main() -> None:
    p = argparse.ArgumentParser(prog="nselab.data.kite_probe")
    p.add_argument("--day", help="day to fetch, YYYY-MM-DD (default: last weekday before today)")
    p.add_argument("--fresh", action="store_true", help="ignore the cached token and log in again")
    a = p.parse_args()

    key, secret = os.environ.get("KITE_API_KEY"), os.environ.get("KITE_API_SECRET")
    if not key or not secret:
        raise SystemExit("Set KITE_API_KEY and KITE_API_SECRET in day-trading/.env first (see this file's header).")

    print("\nKite Connect probe (read-only)\n")
    tok = _session(key, secret, a.fresh)
    c = httpx.Client(timeout=30, headers={"X-Kite-Version": "3", "Authorization": f"token {key}:{tok}"})

    # 1. profile
    s, b = _get(c, "/user/profile")
    if s == 200:
        _ok(f"login works: {b['data'].get('user_shortname')} ({b['data'].get('broker')}), "
            f"exchanges {', '.join(b['data'].get('exchanges', []))}")
    else:
        raise SystemExit(f"  [no]   profile: {s} {b}. Token expired? Run again with --fresh.")

    # 2. instrument token
    token = NIFTY_TOKEN_FALLBACK
    r = c.get(f"{API}/instruments/NSE")
    if r.status_code == 200:
        import io
        inst = pd.read_csv(io.StringIO(r.text))
        row = inst[(inst["tradingsymbol"] == "NIFTY 50") & (inst["segment"] == "INDICES")]
        if len(row):
            token = int(row.iloc[0]["instrument_token"])
            _ok(f"instrument list: {len(inst):,} NSE instruments, NIFTY 50 token {token}")
    else:
        _no(f"instrument list: HTTP {r.status_code}; using known token {token}")

    # 3. quote (live data, Connect plan)
    s, b = _get(c, "/quote/ltp", i="NSE:NIFTY 50")
    if s == 200:
        _ok(f"quote: NIFTY 50 last price {b['data']['NSE:NIFTY 50']['last_price']}")
    else:
        _no(f"quote: HTTP {s} {b.get('error_type') if isinstance(b, dict) else ''} "
            f"{b.get('message') if isinstance(b, dict) else b}")

    # 4. one day of 1-minute candles (Connect plan)
    day = dt.date.fromisoformat(a.day) if a.day else dt.date.today() - dt.timedelta(days=1)
    while not a.day and day.weekday() >= 5:
        day -= dt.timedelta(days=1)
    s, b = _get(c, f"/instruments/historical/{token}/minute",
                **{"from": f"{day} 09:15:00", "to": f"{day} 15:30:00"})
    if s != 200:
        _no(f"historical {day}: HTTP {s} {b.get('error_type') if isinstance(b, dict) else ''} "
            f"{b.get('message') if isinstance(b, dict) else b}")
        print("\n  Historical candles need the paid Kite Connect plan (the free Personal plan has none).")
        return
    candles = b["data"]["candles"]
    if not candles:
        _no(f"historical {day}: no candles (holiday or weekend?). Try --day YYYY-MM-DD.")
        return
    k = pd.DataFrame(candles, columns=["ts", "open", "high", "low", "close", "volume"])
    k["ts"] = pd.to_datetime(k["ts"]).dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    _ok(f"historical {day}: {len(k)} one-minute candles, {k.ts.min():%H:%M}-{k.ts.max():%H:%M}, "
        f"open {k.open.iloc[0]} close {k.close.iloc[-1]}, volume sum {int(k.volume.sum())}")

    # 5. compare with our store
    from .store import load_bars
    ours = load_bars("NIFTY", day, day)
    if ours.empty:
        print(f"  [--]   our store has no NIFTY bars for {day}; nothing to compare.")
        return
    m = k.merge(ours, on="ts", suffixes=("_kite", "_ours"))
    diff = {col: float((m[f"{col}_kite"] - m[f"{col}_ours"]).abs().max()) for col in ("open", "high", "low", "close")}
    only_k, only_o = len(k) - len(m), len(ours) - len(m)
    print(f"  [cmp]  {len(m)} matching minutes, {only_k} only in Kite, {only_o} only in ours; "
          f"max abs diff: " + ", ".join(f"{c} {v:.2f}" for c, v in diff.items()))


if __name__ == "__main__":
    main()
