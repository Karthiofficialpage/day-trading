/** The 50-point levels counted from the day's open instead of the opening candles' starting line. */
import type { Bar } from "@/lib/api"
import type { OpeningSetup } from "@/lib/toolbox"

const DAY = 86400
const OPEN = 555 * 60 // 09:15

/**
 * The 09:15 candle opens at the same price on every timeframe, so this needs no 1-minute chart, and a doji
 * opening has levels too. Null until that candle is loaded.
 */
export function dayOpenSetup(today: Bar[]): OpeningSetup | null {
  const b = today.find((x) => x.time % DAY === OPEN)
  if (!b) return null
  const c = { open: b.open, high: b.high, low: b.low, close: b.close, colour: (b.close > b.open ? "green" : b.close < b.open ? "red" : "doji") as "green" | "red" | "doji" }
  return { date: new Date(b.time * 1000).toISOString().slice(0, 10), first: c, second: c, combo: "open", doji: false, start: b.open, source: "open" }
}
