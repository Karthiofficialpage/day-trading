# NSE Strategy Lab

A local tool for testing intraday strategies on **NIFTY 50**. You can backtest strategies and paper-trade historical days by hand through a simulated broker that follows Kite's order rules and charges. All amounts are in ₹. Everything runs on your own machine from CSV files: there's no login, no APIs and no real orders.

## Start it

| | |
|---|---|
| **macOS** | Double-click `start.command` (or run `./start.sh`) |
| **Windows** | Double-click `start.bat` (close it with `stop.bat`) |

The first run installs `uv` (the Python manager) and the npm packages, then builds the web UI for production (about a minute). Later starts rebuild only when the web code changed, so they are quick. After that it starts:

- the engine on http://localhost:8765
- the web UI on http://localhost:3210 (the production build, `next start`)

It then opens your browser. You need Node.js LTS: the script installs it with Homebrew on a Mac or winget on Windows if it's missing. To use different ports, set `ENGINE_PORT` and `WEB_PORT`. For working on the UI with hot reload, run `npm run dev` in `web/` instead.

## Pages

| Page | What it's for |
|---|---|
| **Terminal** | Replay any NIFTY 50 day you have data for, minute by minute (1× to 600×, step, or jump to a time). Trade it with the order window (MARKET/LIMIT/SL/SL-M, MIS/NRML/CNC, keys B / S / Esc). Orders, Positions, Trades and Funds update live. **Save to Results** keeps a session; **Carry account** keeps your P&L running across days. |
| **Lab** | Backtest a strategy over any date range, timeframe and set of session windows (for example `09:15-11:15,12:15-14:15`), with your capital and position sizing. |
| **Results / Dashboard** | View a run by **Day / Week / Month / Year**. Day shows candles with entry/exit markers and intraday P&L. Week shows day cards and a P&L split by session. Month is a calendar heatmap. Year has month tiles, the equity curve and a session × month table. Every view can filter to a single session. |
| **Compare** | Overlay runs and compare them side by side, or sweep one setting (sessions, timeframe, strategy, target, stop, …). |
| **Data** | Check what the CSV covers, re-import, or upload a replacement CSV. |

## Data

Put 1-minute CSV files in the `data/` folder and name each one after the instrument, for example `NIFTY 50_minute.csv`.

- **Columns:** `date` (or `timestamp`, or `date` + `time`), `open`, `high`, `low`, `close`, `volume`. Times are IST.
- **Importing:** the engine imports new or changed files when it starts. You can also import from the Data page, which shows a coverage calendar of missing and partial days.
- **How NIFTY is traded:** as a futures contract (lot 65, futures margin and charges), filled at the index price as a proxy.

## Simulated broker

`engine/nselab/broker/`. Charges follow `engine/nselab/conf/charges.yaml` (Zerodha's schedule: brokerage, STT, exchange charges, SEBI fee, stamp duty and GST). Some rates are dated and switch automatically by trade date. Check them against Zerodha's calculator from time to time.

Fill rules:

- An order placed after a bar closes fills on the next 1-minute bar.
- MARKET orders fill at the bar's open plus slippage.
- LIMIT orders fill when the bar touches the price.
- SL and SL-M orders trigger when the bar trades through the trigger price.
- If the stop and the target are both hit inside one bar, the stop is assumed to fill first.
- MIS positions are squared off automatically at 15:20.

The lot size and margin are in `engine/nselab/conf/instruments.yaml`.

## Strategies

`engine/nselab/strategy/` contains:

- Opening Range Breakout
- VWAP Pullback
- EMA Crossover
- Supertrend Flip
- RSI Mean Reversion

Each one only decides when to enter. The exits are shared settings: stop (ATR, %, or the strategy's own level), target (an R multiple), trailing stop, and exit at the end of a session.

To add a strategy, create a subclass of `Strategy` with a `signals()` method and register it in `strategy/__init__.py`.

## Command line

```bash
cd engine
uv run python -m nselab.data.cli import                         # import new/changed CSVs from data/
uv run python -m nselab.data.cli gaps NIFTY --start 2026-01-01  # missing / partial days
uv run --group dev pytest                                       # engine tests
```

This is a simulator for research. It never places real orders and is not investment advice.

Charts by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache-2.0).
