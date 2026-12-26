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
| Any bubble | This candle traded more, or more one-sidedly, than 75% of the candles before it, in at least 2 of 3 windows (the last 20, 50 and 100 candles) |
| Size | Small from 75%, medium from 90%, large from 97% |
| Position | The price row where the leading side won by the most: where buyers or sellers were strongest |
| Green | Buying led, and the candle closed up |
| Red | Selling led, and the candle closed down |
| Yellow | The two disagree (buying led but the candle fell, or the reverse), or buys and sells were almost equal |
| Arrow | On the first later candle that **closed** beyond the bubble candle's high or low, within 12 candles the same day. A dotted line in the bubble's colour leads to it |
| Number | The candle's volume. In the Pine version, point at it for buy, sell, delta and the nearest level |

## Read it at a level

A bubble shows effort. The arrow shows the result.

| At the level | Possible reading |
|---|---|
| Green bubble, then an up arrow above the band | Buyers pushed through |
| Green bubble, then a down arrow | Buying was absorbed: the break up failed |
| Red bubble, then a down arrow below the band | Sellers pushed through |
| Red bubble, then an up arrow | Selling was absorbed: the level held |
| Yellow bubble | Effort without a result inside the candle, sometimes absorption. Wait for the arrow |
| Bubble with no arrow | Price stayed inside that candle's range for 12 candles |

**A bubble's colour does not predict the next move.** On NIFTY, with delta estimated from smaller candles (5-minute: 29 days, 15-minute: 139 days, up to 4 Dec 2026), price went the bubble's way 49 to 53% of the time over the next 1, 3 and 6 candles. The arrow appears after the break, so it confirms a move and does not forecast one. Trading the arrow has not been tested.

## Settings to try

- **Too many bubbles:** raise "Small from" to 85 or 90.
- **Levels from the day's open:** set "Levels start from" to Day's open. The same 50-point levels and bands are then counted from the day's opening price instead of the starting line.
- **Only our levels:** switch on "Only bubbles inside a level's band".
- **Bubbles beside the candles:** set the place to "Candle high / low": red at the high, green and yellow at the low.
- **More or fewer arrows:** "Break arrows for" All, Medium and large, or None.
- **One-sided candles only:** set "Unusual by" to Delta.
- **An option's own chart:** set the row size to 0.5 or 1. The 50-point levels are for the index, so switch them off there.

## Good to know

- The forming candle's bubble can appear, change or vanish until the candle closes.
- The 09:15 candles are nearly always large, because they are compared with the end of the day before.
- For NIFTY, the volume is what TradingView reports for the index. The buy and sell split can be TradingView's estimate from smaller candles, not real order flow.
- The Pine version starts after 100 candles with footprint data; the extension starts after 20, so the first bubbles can differ.
- Numbers show for the newest 500 bubbles, levels for the last day.
