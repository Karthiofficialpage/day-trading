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

- **Market Lab** on http://localhost:8820 (the `market-lab/` app; the first start downloads its data, 5-20 minutes, while the rest is already usable; log in `.run/market-lab.log`)

It then opens your browser. You need Node.js LTS: the script installs it with Homebrew on a Mac or winget on Windows if it's missing. To use different ports, set `ENGINE_PORT` and `WEB_PORT`. For working on the UI with hot reload, run `npm run dev` in `web/` instead.

## Pages

| Page | What it's for |
|---|---|
| **Terminal** | Replay any NIFTY 50 day you have data for, minute by minute (1× to 600×, step, or jump to a time). Trade it with the order window (MARKET/LIMIT/SL/SL-M, MIS/NRML/CNC, keys B / S / Esc open the order window; ⌘/Ctrl+B and ⌘/Ctrl+S buy or sell the **Quick qty** at market at once, ⌘/Ctrl+X exits every open position, ⌘/Ctrl+\ hides the side panel). Orders, Positions, Trades and Funds update live. **Save to Results** keeps a session; **Carry account** keeps your P&L running across days. |
| **Practice** | The same broker screen with a **practice account**: fake money that carries from day to day, kept in `data/practice.db`. Pick a day or a **Random day** you haven't practised, trade it by hand (B / S, MARKET/LIMIT/SL/SL-M), and every order and trade is saved as it happens. No rewinds and no auto-trading, like a live day. The day settles into your cash at 15:30, on **End day**, or when you start another day. |
| **Journal** | Your practice record: account cash, win rate, average win and loss, P&L per day, results by setup, and the cash ledger. Each trade takes a journal entry: setup, how well you followed your plan (stars), a mistake, tags and notes. Add, withdraw or reset funds here. |
| **Lab** | Backtest a strategy over any date range, timeframe and set of session windows (for example `09:15-11:15,12:15-14:15`), with your capital and position sizing. |
| **Results / Dashboard** | View a run by **Day / Week / Month / Year**. Day shows candles with entry/exit markers and intraday P&L. Week shows day cards and a P&L split by session. Month is a calendar heatmap. Year has month tiles, the equity curve and a session × month table. Every view can filter to a single session. |
| **Compare** | Overlay runs and compare them side by side, or sweep one setting (sessions, timeframe, strategy, target, stop, …). |
| **Data** | Check what the CSV covers, re-import, or upload a replacement CSV. |

## Studies on TradingView (Chrome extension)

`tv-extension/` draws the chart's studies on TradingView's own charts at tradingview.com, one day at a time: the **active day**, the last day on screen. While you trade that is today; scroll or jump to an old date (or use bar replay) and the studies move to that day. Only that day and the one before it are read and worked out, and the drawing stays inside that day's stretch of the chart, so it stays fast and the other days stay clean. A small "NSE Lab · date" tag at the bottom says which day it is. If TradingView hasn't loaded that day's open or the day before yet, the extension asks it for more history, as scrolling left would. It uses the same code as the Strategy Lab chart (`web/components/charts/`), so the two match:

- **Smart money:** BOS / CHoCH, swing labels, order blocks (fresh / tested / broken), fair value gaps
- **Value area:** yesterday's (or today's developing) POC, VAH, VAL and profile rows; the TPO profile
- **Opening lines:** starting line, the 50-point levels with their ±15 bands, and real moves past a band. "Levels start from" in the popup counts the levels from the opening candles' starting line or from the day's open
- **Volume footprint:** buying and selling imbalances, live (see below)

`start.command` / `start.sh` / `start.bat` build it into `tv-extension/dist` every time they run. Load it in Chrome once:

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick the `tv-extension/dist` folder.
3. Open or refresh a TradingView chart. The extension's button (puzzle-piece menu, pin it) switches each study on or off.

After that, every start rebuilds it and the loaded extension picks up the new build within a minute by itself, already-open TradingView tabs included. It reads the bars TradingView has loaded and draws over the price pane; it adds nothing to your layout (no drawings, no indicators) and sends nothing anywhere. It relies on TradingView's page internals, so a TradingView update can break it until it is adjusted.

**Volume footprint.** Set the chart type to Volume footprint (needs a TradingView plan that includes it). The extension reads TradingView's own rows for the active day, twice a second, and marks:

- a **buy imbalance** where the buys in a row are more than 3 times the sells one row below, and a **sell imbalance** where the sells are more than 3 times the buys one row above;
- a **zone** where three or more on the same side stack up, drawn until a closed candle closes through it;
- **Delta ÷ Volume %** under every candle of the day, in a row just above TradingView's own table: (buys − sells) ÷ (buys + sells). −17.5% means sellers led by 17.5% of that candle's volume. Green is buying, red is selling, and a stronger colour is more one-sided. Zoom in until the numbers fit; narrow candles show the colour only;
- **absorption**, where one side pushed hard but price closed against it. **Selling absorbed** (green, under the candle): Delta ÷ Volume is −20% or lower, yet the candle closed in the upper half of its range. **Buying absorbed** (red, above it): +20% or higher, yet it closed in the lower half. The candle's volume must be at least the average of the 20 before it, and only closed candles are marked. The same mark also sits on top of that candle's box in the Delta ÷ Volume % row. Both limits are in the popup. It describes what happened on that candle; it has not been tested as an entry signal.

The ratio, stacked count, minimal volume and "Ignore zeros" are the ones in that chart's own settings, so set Row size to Manual there for steady rows. A movable panel shows the newest candle's rows, delta, delta ÷ volume, CVD and the nearest zones; the extension's popup shows the same, switches each part on or off, and saves the day as CSV (Downloads › NSE Lab footprint). With several charts in one layout, a candle chart also shows the zones of a footprint chart with the same symbol and timeframe. Tests: `node --test 'tv-extension/test/*.test.mjs'`.

**Footprint bubbles.** One bubble per unusually busy candle of the active day, at the price where the leading side was strongest: green when buying led and the candle rose, red when selling led and it fell, yellow when they disagree or balance, bigger when more unusual. An arrow marks the later candle that closed beyond the bubble's candle. The popup sets what counts as unusual (volume, delta or either), the sizes, the number shown, and "Only at the opening lines' levels". It needs the Volume footprint chart type, on this chart or on another chart of the layout with the same symbol and timeframe. The same study as a Pine script, and how to read it: [pine/README.md](pine/README.md).

**Auto trade on imbalances (paper money only).** In the paper trading panel, Trade tab, switch on "Trade footprint imbalances" with the Volume footprint chart in front. It stays on that symbol and timeframe, in that browser tab, until you switch it off.

- **Entry:** a candle *closes* with a stacked buy zone (long) or sell zone (short), in the zone's own direction (green or red), **at a 50 level**: it touched the level and closed on the trade's side. A level gives one trade a side until price reaches another level. "Every zone" drops the level rule; on a 1-minute chart that can mean over 100 trades a day. On an index or futures chart it buys the modelled ATM CE or PE; on an option's own chart it only buys. One auto trade at a time, none after 15:15.
- **Opposite imbalance:** a closed candle with a zone on the other side exits the trade, exits and reverses, or is ignored.
- **Opposite zone ahead:** an unbroken zone on the other side that comes before the target becomes the target: a buy aims for the bottom of the sell zone above, a sell for the top of the buy zone below. If that zone is less than 10 points away (adjustable), or price is already in it, there is no entry. A zone is gone once a closed candle closes through it.
- **Retest:** price has moved clear of a standing zone, comes back into it and closes out of it again in the zone's direction. One entry per zone, away from the 50 levels too, with the same rule for an opposite zone ahead. So price that reaches a sell zone and turns down can be sold back towards the buy zone, and the other way round.
- **Stop:** the signal candle's low for a buy, its high for a sell.
- **Automatic target (and stop, if you pick it)** use the opening lines and the trend (the day's last real move past a band). With the trend: target the next 50 level, stop behind the last level's ±15 band. Otherwise: target the near edge of the next level's band, stop at the last level. Each can instead be fixed to the level, the band or your own points.
- **Trade lines:** entry, stop and target are drawn on the chart. Drag the stop or target tag to move it, click the entry tag to exit. Closed trades stay as a line from entry to exit with their points.
- **Full NIFTY move:** every trade, target and stop shows the chart's own points (+ in your favour, − against) next to the option's. "How to read these numbers" in both panels explains them.
- **Points** are the contract's own price (exit − entry) before charges, to compare with Zerodha's average price and LTP. On an index or futures chart the option price is modelled, so for a true comparison trade on the option's own chart.

Keep the chart on the newest candle: signals wait while an older day is on screen.

**Day results (separate from paper trading).** Open any date and this panel lists every trade the same rules would have taken that whole day, with no replay, and draws them numbered on the chart. It has its own switch in the popup and its own target, stop and lots, and it never changes the paper account's P&L, points, journal or CSV. The starting line is used only from 09:17, when it is known (the day's open from the first candle). Fills are at the signal candle's close, and when one candle touches both stop and target the stop counts first. It needs that day's footprint: the panel says how many candles TradingView has loaded.

Two things work a little differently from the Strategy Lab:

- **Opening lines** come from the 09:15 and 09:16 one-minute candles. Open each day once on the 1-minute chart; the extension remembers it and then shows the lines on every timeframe. (Checked against the engine for 4 Dec 2026: same starting line, and the same value area on the 1-minute chart.) With "Levels start from" set to Day's open they are counted from the 09:15 opening price instead: any timeframe, doji openings too. Auto trades, Day results and "Only at the opening lines' levels" follow the same choice.
- **Value area** counts the candles of the chart's timeframe. The Strategy Lab counts 1-minute candles, so the 1-minute chart gives the same POC / VAH / VAL.

## Market Lab (a second app, port 8820)

`market-lab/` holds [heysanjeevv/market-lab](https://github.com/heysanjeevv/market-lab) (MIT): an NSE dashboard with Smart Money (every F&O stock's move since the open), a Sector Map, charts with smart-money layers, research notes and a 23-strategy swing backtest. It is a separate Python app with no login: it reads public data (NSE's website, Yahoo Finance, Google News, Wikipedia) from your computer.

`start.command` / `start.sh` / `start.bat` start it with everything else (and set it up on the first run), and closing
the window or `stop.bat` stops it. To run it on its own:

```bash
cd market-lab
bash serve.sh     # sets itself up the first time, then serves http://localhost:8820 (MARKET_LAB_PORT changes it)
bash install.sh   # refresh its prices and re-run the backtest
```

On Windows use `serve.bat` and `install.bat`. The **Market Lab** button in the top bar opens it.

## Data

Put 1-minute CSV files in the `data/` folder and name each one after the instrument, for example `NIFTY 50_minute.csv`.

- **Columns:** `date` (or `timestamp`, or `date` + `time`), `open`, `high`, `low`, `close`, `volume`. Times are IST.
- **Importing:** the engine imports new or changed files when it starts. You can also import from the Data page, which shows a coverage calendar of missing and partial days.
- **From TradingView:** `uv run --group tv python -m nselab.data.tv_fetch` opens Chrome on TradingView. You sign in there yourself, then it pulls 1-minute bars as far back as your plan allows (about 5,000 bars without a login, more on paid plans) into `data/tradingview/` and imports them. The bars come from the chart's own feed, not from Chrome storage, which holds no bar history. Add `--interval 5` for TradingView's own 5-minute bars, which go back further (about 6 months on Pro). They're kept the same way, in `data/tradingview_5m/` and `data/bars_5m/`. Days that have only 5-minute bars (June–September 2026) show up in the Replay day picker: they play 5 minutes per step, the chart shows a **5-min data** badge, and the strategy runs on 5-minute candles with the starting line from the 09:15 and 09:20 candles. The Lab can backtest on them too (`bars: "5m"`).
- **How NIFTY is traded:** as a futures contract (lot 65, futures margin and charges), filled at the index price as a proxy.

## Opening lines and the Finance Trends rules

Our own strategy (`engine/nselab/opening_lines.py`) also carries every rule from the Finance Trends rule book, each a switch in the chart's toolbox (Rule settings) and on the Strategy page's **Finance Trends rules** tab: entry window (E2/E8), opening watch (E4), fair value gap (E5), wait after a stop (E6), with the day (E7), next candle decides (E10), re-arm after a target (E11), no entry on the exit candle, minimum reward, resistance and support zones (R1–R5, `sr_zones.py`), the late opening-range scalp (SC1–SC5) and the level break (B1–B5, T1–T4, both in `extra_rules.py`), plus their exits (stop at the crossed level, target on a close inside its band, max loss). With their settings our engine takes 99.8% of the same entries as theirs on 2026 data; the rest differ only because ours fills like Kite (market orders at the next open).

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
uv run --group tv python -m nselab.data.tv_fetch                # pull 1-min bars from TradingView (you sign in)
uv run --group tv python -m nselab.data.tv_fetch --interval 5   # same for 5-min bars
uv run python -m nselab.data.cli gaps NIFTY --start 2026-01-01  # missing / partial days
uv run --group dev pytest                                       # engine tests
```

This is a simulator for research. It never places real orders and is not investment advice.

Charts by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache-2.0).
