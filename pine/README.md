# Footprint bubbles: guide

`footprint-bubbles.pine` shows where unusually heavy buying or selling happened, next to our 50-point levels. The Chrome extension draws the same bubbles, with the same rules.

## Add it to TradingView

1. Open a TradingView chart, for example NIFTY on 1 or 5 minutes.
2. Open the **Pine Editor**, and create a new indicator.
3. Delete what is there, paste all of `footprint-bubbles.pine`, and click **Save**.
4. Click **Add to chart**. Change the settings with the gear next to its name.

It needs a plan with footprint data (Premium or Ultimate), the symbol must have volume, and the chart type can stay on normal candles. To match the Volume footprint chart, use the same row size in both.

## Read a bubble

| What you see | What it means |
|---|---|
| Any bubble | This candle traded more, or more one-sidedly, than at least 75% of the 100 candles before it |
| Size | Small from 75%, medium from 90%, large from 97% |
| Position | The price row where that candle traded the most |
| Green / red | Buying led / selling led |
| Yellow | Heavy trading, but buys and sells almost equal (delta under 5% of volume) |
| Number | The candle's volume. In the Pine version, point at it for buy, sell, delta and the nearest level |

## Read it at a level

A bubble shows effort. Wait for the candles after it to show the result.

| At the level | Possible reading |
|---|---|
| Large green, and price closes above the band and stays there | Buyers pushed through: a real break up |
| Large green, but price stalls or closes back below | Buying was absorbed by sellers: the break may fail |
| Large red, and price closes below the band and stays there | Sellers pushed through: a real break down |
| Large red, but price holds or closes back above | Selling was absorbed by buyers: the level may hold |
| Yellow | A fight with no winner yet |
| A break with no bubble | Little volume behind it |

These are readings to test, not tested signals: no backtest has been run on them.

## Settings to try

- **Too many bubbles:** raise "Small from" to 85 or 90.
- **Only our levels:** switch on "Only bubbles inside a level's band".
- **One-sided candles only:** set "Unusual by" to Delta.
- **An option's own chart:** set the row size to 0.5 or 1. The 50-point levels are for the index, so switch them off there.

## Good to know

- The forming candle's bubble can appear, change or vanish until the candle closes.
- The 09:15 candles are nearly always large, because they are compared with the end of the day before.
- For NIFTY, the volume is what TradingView reports for the index. The buy and sell split can be TradingView's estimate from smaller candles, not real order flow.
- The Pine version starts after 100 candles with footprint data; the extension starts after 20, so the first bubbles can differ.
- Numbers show for the newest 500 bubbles, levels for the last day.
