"use client"

import * as React from "react"
import { Search } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

type Term = [short: string, full: string, meaning: string]
type Group = { title: string; terms: Term[] }

const GROUPS: Group[] = [
  {
    title: "Lines on the chart",
    terms: [
      ["Day H", "Day high", "Highest price so far today"],
      ["Day L", "Day low", "Lowest price so far today"],
      ["PDH", "Previous day high", "Yesterday's highest price"],
      ["PDL", "Previous day low", "Yesterday's lowest price"],
      ["PDC", "Previous day close", "Yesterday's last price"],
      ["Open", "Today's open", "First price at 09:15"],
      ["O H L C", "Open, high, low, close", "A candle's four prices (top-left legend)"],
      ["LTP", "Last traded price", "The latest price"],
      ["Start", "Starting line", "1st candle's low (2nd green) or high (2nd red)"],
      ["+50 / −100", "Level", "Points above / below the starting line"],
      ["±15", "Noise band", "Range around a level; a close beyond it is a real move"],
    ],
  },
  {
    title: "Value area & studies",
    terms: [
      ["POC", "Point of control", "Price traded longest: the fairest price"],
      ["VA", "Value area", "The 70% of the profile around the POC"],
      ["VAH", "Value area high", "Top of the value area"],
      ["VAL", "Value area low", "Bottom of the value area"],
      ["TPO", "Time price opportunity", "Profile in 30-min letters"],
      ["IB", "Initial balance", "Range of the first hour"],
      ["FVG", "Fair value gap", "Gap price skipped, shaded till filled"],
      ["BOS", "Break of structure", "A close past the last swing high / low, with the trend"],
      ["CHoCH", "Change of character", "The same break against the trend: it may be turning"],
      ["OB", "Order block", "Last opposite-colour candle before a break; drawn till closed through"],
      ["HH · HL · LH · LL", "Swing labels", "Higher high, higher low, lower high, lower low"],
      ["EMA 20", "Exponential moving average", "Last 20 closes, recent weigh more"],
      ["VWAP", "Volume-weighted average price", "Day's average price"],
      ["ST (10, 3)", "Supertrend", "Trend line: 10-candle ATR × 3"],
      ["ATR", "Average true range", "Typical candle size"],
      ["Δ", "Delta", "Close − previous close"],
      ["Σ day", "Day total", "Delta added up since 09:15"],
    ],
  },
  {
    title: "Our strategy rules",
    terms: [
      ["S1–S3", "Setup", "Opening combo, starting line, doji opening"],
      ["L1–L2", "Levels", "Level every 50 pts, ±15 band"],
      ["E1", "Entry 1", "Close 15+ pts past a level"],
      ["P1", "Profile", "How the value area is built"],
      ["V1 / V2", "Value-area rejection", "Wick past VAL / VAH, closes back inside"],
      ["V3", "Acceptance", "2 closes outside value; the edge flips"],
      ["V4", "Failed breakout", "Pokes out, can't hold, runs to the other side"],
      ["X1–X7", "Exits", "Target, stop, wait-and-check, OCO, square-off"],
      ["G1–G5", "Gates", "Rule order: setup, time, one position, day limit, no room"],
      ["K1–K4", "Kite execution", "How fills, points and ₹ are counted"],
      ["▲ / ▼", "Up / down signal", "Buy / sell prediction"],
      ["✓ ✗ ○ …", "Prediction result", "Right, wrong, neither by 15:20, still running"],
      ["#1", "Trade number", "Trades of the day in order; click for details"],
    ],
  },
  {
    title: "Orders (as on Kite)",
    terms: [
      ["MARKET", "Market order", "Fills now at the best price"],
      ["LIMIT", "Limit order", "Fills at your price or better"],
      ["SL", "Stop-loss (limit)", "Triggers at a price, then a limit order"],
      ["SL-M", "Stop-loss market", "Triggers at a price, then a market order"],
      ["OCO", "One cancels the other", "Target and stop linked: one fills, the other cancels"],
      ["MIS", "Margin intraday square-off", "Intraday; closed automatically at 15:20"],
      ["NRML", "Normal", "Futures / options carried overnight"],
      ["CNC", "Cash and carry", "Delivery: shares kept"],
      ["FUT", "Futures", "NIFTY futures: lot of 65, ₹65 a point"],
      ["Units", "Small size", "Single units at the index price, ₹1 a point"],
      ["Qty / Lot", "Quantity / lot", "How many units; a lot is the exchange's minimum block"],
      ["Tick", "Tick size", "Smallest price step: ₹0.05"],
      ["TRIGGER PENDING", "Order status", "Stop order waiting for its trigger price"],
    ],
  },
  {
    title: "Money & charges",
    terms: [
      ["P&L", "Profit and loss", "What a trade or day made"],
      ["Gross", "Before charges", "Points × quantity"],
      ["Net", "After charges", "Gross − all charges"],
      ["₹/pt", "Rupees per point", "One point's worth for your size"],
      ["Margin", "Blocked funds", "Held while a position is open"],
      ["STT", "Securities transaction tax", "Government tax, sell side"],
      ["GST", "Goods and services tax", "18% on brokerage and fees"],
      ["SEBI fee", "Regulator fee", "₹10 per crore traded"],
      ["Stamp duty", "State tax", "Buy side only"],
      ["Brokerage", "Broker fee", "₹20 or 0.03% an order, the lower"],
    ],
  },
  {
    title: "Results & predictions",
    terms: [
      ["Win rate", "Winning trades %", "Trades that made points ÷ all trades"],
      ["Accuracy", "Right predictions %", "Right ÷ (right + wrong)"],
      ["PF", "Profit factor", "Money won ÷ money lost; above 1 makes money"],
      ["Expectancy", "Average per trade", "What one trade earns on average"],
      ["Max DD", "Maximum drawdown", "Biggest fall from a peak in equity"],
      ["Sharpe", "Sharpe ratio", "Return for the ups and downs taken"],
      ["Best (MFE)", "Max favourable excursion", "Furthest price went our way"],
      ["Worst (MAE)", "Max adverse excursion", "Furthest price went against us"],
      ["R:R", "Reward to risk", "Target distance ÷ stop distance"],
    ],
  },
  {
    title: "Market & time",
    terms: [
      ["NSE", "National Stock Exchange", "Where NIFTY trades"],
      ["NIFTY 50", "Index of 50 large stocks", "The one instrument we trade"],
      ["IST", "Indian Standard Time", "All chart times"],
      ["1m / 5m / 1h", "Candle size", "1 minute, 5 minutes, 1 hour per candle"],
      ["S1 / S2", "Session 1 / 2", "09:15–11:15 and 12:15–14:15 windows"],
      ["09:15", "Market open", "First candle; opening combo"],
      ["15:20", "Square-off", "Open MIS trades closed"],
      ["15:30", "Market close", "Last candle 15:29"],
    ],
  },
]

// four columns of about the same height, so it all fits one laptop screen
const COLUMNS = [
  ["Lines on the chart", "Results & predictions"],
  ["Value area & studies", "Money & charges"],
  ["Our strategy rules", "Market & time"],
  ["Orders (as on Kite)"],
]

/** Every short form the app uses, on one screen: search to narrow it down. */
export default function GlossaryPage() {
  const [q, setQ] = React.useState("")
  const s = q.trim().toLowerCase()
  const groups = GROUPS.map((g) => ({
    ...g,
    terms: s ? g.terms.filter((t) => t.join(" ").toLowerCase().includes(s)) : g.terms,
  })).filter((g) => g.terms.length)

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col gap-2.5 overflow-hidden px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">Glossary</h1>
          <p className="text-muted-foreground text-xs">Every short form on the chart, the toolbars and the reports.</p>
        </div>
        <div className="relative w-72">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input autoFocus placeholder="Search, e.g. VAH or drawdown" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
      </div>
      {/* columns balance the groups so everything fits one screen on a laptop; smaller screens scroll this area only */}
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid items-start gap-2.5 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((col, ci) => (
          <div key={ci} className="flex flex-col gap-2.5">
        {groups.filter((g) => col.includes(g.title)).map((g) => (
          <Card key={g.title} className="gap-1.5 py-2.5 [@media(max-height:860px)]:gap-1 [@media(max-height:860px)]:py-2">
            <CardHeader className="px-4">
              <CardTitle className="text-sm">{g.title}</CardTitle>
            </CardHeader>
            <CardContent className="px-4">
                <dl className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 text-xs [@media(max-height:860px)]:gap-y-0.5 [@media(max-height:860px)]:text-[0.6875rem] [@media(max-height:860px)]:leading-tight">
                  {g.terms.map(([short, full, meaning]) => (
                    <React.Fragment key={short}>
                      <dt><Badge variant="secondary" className="h-[1.125rem] px-1.5 font-mono text-[0.6875rem] whitespace-nowrap">{short}</Badge></dt>
                      <dd className="min-w-0 leading-snug">
                        <span className="font-medium">{full}</span>
                        <span className="text-muted-foreground"> · {meaning}</span>
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
            </CardContent>
          </Card>
        ))}
          </div>
        ))}
      </div>
        {!groups.length && <p className="text-muted-foreground pt-10 text-center text-sm">Nothing matches “{q}”.</p>}
      </div>
    </div>
  )
}
