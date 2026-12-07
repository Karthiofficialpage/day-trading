"""Pull 1-minute bars from TradingView with your own login, as far back as your plan lets the chart go.

TradingView does not keep chart history in Chrome storage (localStorage / IndexedDB hold layouts and
settings, not bars): every chart streams its bars over a websocket. So this script does what the chart
does: it opens that same websocket with your session's auth token and keeps asking for older bars
("request_more_data", like scrolling the chart left) until TradingView sends no more.

Login: a Chrome window opens on tradingview.com with its own profile (data/cache/tradingview_profile).
Sign in there yourself, once; the script only reads the session token the page already holds
(window.user.auth_token). Your password never passes through this script. Later runs reuse the profile.

How far back: TradingView caps history by plan (bars per chart), roughly 5k bars on Basic up to 20k+ on
Premium and more on Ultimate (a Pro login gave 10k bars, about 29 days, from the prodata server;
the plain data server stopped at 5k). At 375 one-minute bars a day that is weeks to a few months of 1-minute
data. The script prints what it got. Our older CSV (from 2015) still fills everything before that.

Output: data/tradingview/NSE_NIFTY, 1_tv_<timestamp>.csv in TradingView's own export format
(time in UNIX seconds, open, high, low, close, volume), so the existing importer lays it over the stored
bars day by day (TradingView wins on the days it covers). It is imported right away unless --no-import.

Run:           cd engine && uv run --group tv python -m nselab.data.tv_fetch
               (--group tv brings in Playwright, which drives your installed Google Chrome; no browser download)
Options:       --symbol NSE:BANKNIFTY   --interval 5   --anon (no login: shorter history)   --no-import

Other minute timeframes are kept the same way, beside the 1-minute data: --interval 5 writes
data/tradingview_5m/NSE_NIFTY, 5_tv_<timestamp>.csv and rebuilds data/bars_5m/NIFTY/<YYYY-MM>.parquet.

Use it for your own backtesting only, gently: TradingView's terms restrict automated data collection,
and an account that pulls aggressively can be limited.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import random
import re
import string
import time
from pathlib import Path

import pandas as pd

from ..config import CACHE_DIR, DATA_DIR

WS_URL = "wss://{server}.tradingview.com/socket.io/websocket?from=chart%2F&type=chart"
ORIGIN = "https://www.tradingview.com"
PROFILE = CACHE_DIR / "tradingview_profile"
OUT_DIR = DATA_DIR / "tradingview"
ANON_TOKEN = "unauthorized_user_token"
PAGE = 5000                     # bars per request; TradingView answers with up to this many
FRAME = re.compile(r"~m~(\d+)~m~")


# ---------------------------------------------------------------- login (token from your own session)

def get_token(timeout_s: int = 600) -> tuple[str, str]:
    """Open Chrome on TradingView with our own profile; wait until you are signed in; return
    (auth_token, plan). Nothing is typed for you: you sign in in the window."""
    try:
        from playwright.sync_api import Error as PwError, sync_playwright
    except ImportError:
        raise SystemExit("Playwright is not installed. Run it as:  cd engine && uv run --group tv python -m nselab.data.tv_fetch")
    PROFILE.mkdir(parents=True, exist_ok=True)
    js = "() => window.user && window.user.auth_token ? [window.user.auth_token, window.user.pro_plan || 'free'] : null"
    with sync_playwright() as p:
        try:
            ctx = p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=False,
                                                       viewport=None, args=["--start-maximized"])
        except PwError as e:
            raise SystemExit(f"Could not start Google Chrome through Playwright: {e}")
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.goto("https://www.tradingview.com/chart/", wait_until="domcontentloaded")
        told = False
        end = time.time() + timeout_s
        try:
            while time.time() < end:
                try:
                    got = page.evaluate(js)
                except PwError:                      # page is navigating (e.g. right after sign-in)
                    got = None
                if got:
                    return got[0], got[1]
                if not told:
                    print("  Sign in to TradingView in the Chrome window that just opened. Waiting…")
                    told = True
                time.sleep(2)
        finally:
            ctx.close()
    raise SystemExit("No TradingView login after 10 minutes; nothing fetched.")


# ---------------------------------------------------------------- websocket protocol

def _frame(obj) -> str:
    s = json.dumps(obj, separators=(",", ":")) if not isinstance(obj, str) else obj
    return f"~m~{len(s)}~m~{s}"


def _msg(method: str, params: list) -> str:
    return _frame({"m": method, "p": params})


def _split(raw: str) -> list[str]:
    """One websocket message can carry several ~m~len~m~payload frames. Split on the markers rather
    than trusting the length, which may count bytes where Python counts characters."""
    return [p for p in FRAME.split(raw)[2::2] if p]


def _sid(prefix: str) -> str:
    return prefix + "".join(random.choices(string.ascii_lowercase, k=12))


def fetch(symbol: str, interval: str, token: str, server: str = "data", max_rounds: int = 400,
          pause: float = 0.6) -> pd.DataFrame:
    """All bars TradingView will give for symbol/interval, oldest first. Columns: time (UNIX s, UTC),
    open, high, low, close, volume."""
    from websockets.sync.client import connect

    cs = _sid("cs_")
    bars: dict[int, list[float]] = {}
    with connect(WS_URL.format(server=server), origin=ORIGIN, max_size=None, open_timeout=20,
                 additional_headers={"User-Agent": "Mozilla/5.0"}) as ws:

        def send(method, params):
            ws.send(_msg(method, params))

        def pump(until: set[str], wait: float = 30.0) -> tuple[str, int]:
            """Read until one of `until` arrives for our series; returns (event, new bars)."""
            new = 0
            end = time.time() + wait
            while time.time() < end:
                try:
                    raw = ws.recv(timeout=max(0.5, end - time.time()))
                except TimeoutError:
                    break
                for part in _split(raw):
                    if part.startswith("~h~"):                    # heartbeat: echo it or we get dropped
                        ws.send(_frame(part))
                        continue
                    try:
                        m = json.loads(part)
                    except ValueError:
                        continue
                    if not isinstance(m, dict) or "m" not in m:
                        continue
                    ev, p = m["m"], m.get("p", [])
                    if ev in ("timescale_update", "du") and len(p) > 1:
                        for b in (p[1].get("sds_1") or {}).get("s", []):
                            v = b.get("v")
                            if v and len(v) >= 5:
                                t = int(v[0])
                                if t not in bars:
                                    new += 1
                                bars[t] = [float(x) for x in v[1:5]] + [float(v[5]) if len(v) > 5 else 0.0]
                    elif ev in ("symbol_error", "series_error", "critical_error", "protocol_error"):
                        raise SystemExit(f"TradingView refused: {ev} {p}")
                    if ev in until:
                        return ev, new
            return "timeout", new

        send("set_auth_token", [token])
        send("set_locale", ["en", "US"])
        send("chart_create_session", [cs, ""])
        send("switch_timezone", [cs, "Etc/UTC"])
        sym = "=" + json.dumps({"symbol": symbol, "adjustment": "splits", "session": "regular"})
        send("resolve_symbol", [cs, "sds_sym_1", sym])
        send("create_series", [cs, "sds_1", "s1", "sds_sym_1", interval, PAGE, ""])
        ev, n = pump({"series_completed"})
        print(f"  first page: {n} bars")
        dry = 0
        for r in range(max_rounds):
            time.sleep(pause)                                     # be gentle
            send("request_more_data", [cs, "sds_1", PAGE])
            ev, n = pump({"series_completed"})
            oldest = dt.datetime.fromtimestamp(min(bars), dt.timezone.utc) if bars else None
            print(f"  page {r + 2}: +{n} bars, {len(bars)} total, back to {oldest:%Y-%m-%d}" if oldest else f"  page {r + 2}: +{n}")
            dry = dry + 1 if n == 0 else 0
            if dry >= 2:                                          # twice nothing: that is the plan's limit
                break
        send("chart_delete_session", [cs])

    if not bars:
        return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])
    df = pd.DataFrame([[t, *v] for t, v in sorted(bars.items())],
                      columns=["time", "open", "high", "low", "close", "volume"])
    df["time"] = df["time"].astype("int64")
    return df


# ---------------------------------------------------------------- other minute timeframes (5m, 15m…)

def _minutes(interval: str) -> int | None:
    return int(interval) if interval.isdigit() else None


def import_timeframe(tf: str) -> dict:
    """Rebuild data/bars_<tf>/<SYMBOL>/ from every raw file in data/tradingview_<tf>/, oldest first;
    each file's days replace the same days from older files (as the 1-minute TradingView import does)."""
    from .csv_import import symbol_for
    from .store import _sym_dir, save_bars

    files = sorted((DATA_DIR / f"tradingview_{tf}").glob("*.csv"), key=lambda f: f.stat().st_mtime)
    by_sym: dict[str, list[Path]] = {}
    for f in files:
        sym = symbol_for(f)
        if sym:
            by_sym.setdefault(sym, []).append(f)
    done = {}
    for sym, fs in by_sym.items():
        d = _sym_dir(sym, tf)
        if d.exists():
            for x in d.iterdir():
                x.unlink()
        for f in fs:
            raw = pd.read_csv(f)
            ts = pd.to_datetime(raw["time"], unit="s", utc=True).dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
            df = raw.drop(columns="time").assign(ts=ts)
            done[f.name] = save_bars(sym, df, "tradingview", replace_days=True, tf=tf)
    return done


# ---------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser(prog="nselab.data.tv_fetch", description=__doc__.split("\n")[0])
    ap.add_argument("--symbol", default="NSE:NIFTY", help="TradingView ticker, e.g. NSE:NIFTY, NSE:BANKNIFTY")
    ap.add_argument("--interval", default="1", help="minutes (1, 3, 5, 15, 60…) or D / W")
    ap.add_argument("--anon", action="store_true", help="no login (shorter history)")
    ap.add_argument("--server", choices=["data", "prodata"],
                    help="default: prodata when signed in (paid plans get their full history there), data with --anon")
    ap.add_argument("--no-import", action="store_true", help="only write the CSV")
    a = ap.parse_args()

    if a.anon:
        token, plan = ANON_TOKEN, "anonymous"
    else:
        print("Getting your TradingView session…")
        token, plan = get_token()
    server = a.server or ("data" if a.anon else "prodata")
    print(f"Plan: {plan}. Fetching {a.symbol} @ {a.interval} from {server} …")
    df = fetch(a.symbol, a.interval, token, server)
    if df.empty:
        raise SystemExit("No bars came back.")

    ist = pd.to_datetime(df["time"], unit="s", utc=True).dt.tz_convert("Asia/Kolkata")
    days = ist.dt.date.nunique()
    print(f"Got {len(df):,} bars, {days} days: {ist.iloc[0]:%Y-%m-%d %H:%M} → {ist.iloc[-1]:%Y-%m-%d %H:%M} IST")

    exch, _, tick = a.symbol.partition(":")
    name = f"{exch}_{tick}, {a.interval}_tv_{dt.datetime.now():%Y%m%d-%H%M%S}.csv"
    mins = _minutes(a.interval)
    tf = f"{mins}m" if mins else None
    folder = OUT_DIR if mins == 1 else DATA_DIR / (f"tradingview_{tf}" if tf else "tradingview_other")
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / name
    df.to_csv(out, index=False)
    print(f"Wrote {out}")

    if a.no_import:
        return
    if tf and mins != 1:
        done = import_timeframe(tf)
        print(f"Imported into data/bars_{tf}/: {len(done)} file(s)" if done else
              "Not imported: this ticker is not in instruments.yaml (the CSV is kept).")
    elif mins == 1:
        from .csv_import import import_folder
        done = import_folder(progress=lambda i, n, m: print(f"  {m} ({i + 1}/{n})"))
        print(f"Imported into the bar store: {len(done)} file(s) rebuilt" if done else
              "Not imported: this ticker is not in instruments.yaml (the CSV is kept).")


if __name__ == "__main__":
    main()
