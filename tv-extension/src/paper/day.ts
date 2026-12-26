/**
 * A whole day of auto trades at once, for any day on screen, without replaying it. It feeds the day's closed
 * candles through the auto trader's own rules (auto.ts) on a throwaway account, so the paper account, its
 * P&L, points, journal and CSV are never read for results or written to.
 */
import type { Stack, Verdict } from "../footprint/model.ts"
import { autoStep, standingZones, type Dir, type Lines } from "./auto.ts"
import { tradeLines, type TradeLine } from "./lines.ts"
import { chartDir, classify, fmtTime, fresh, mtm, onQuote, pricePoints, resSeconds, round2, tradePoints, type AutoPrefs, type Prefs, type Quote, type Trade } from "./model.ts"

export const DAY_KEY = "nselab-day"
export type DayRules = Pick<AutoPrefs, "lots" | "where" | "toZone" | "minRoom" | "retest" | "target" | "targetPts" | "stop" | "stopPts" | "opposite" | "trendOnly">
export type DayPrefs = DayRules & { lines: boolean; x: number; y: number; min: boolean }
export const DAY_DEFAULTS: DayPrefs = {
  lots: 1, where: "levels", toZone: true, minRoom: 10, retest: true, target: "auto", targetPts: 50, stop: "candle", stopPts: 15, opposite: "exit", trendOnly: false, lines: true, x: 350, y: 120, min: false,
}
/** How options are modelled and lots are sized: the paper account's settings, read only. */
export type Model = Pick<Prefs, "premium" | "delta" | "lotSizes" | "squareOff">

export type DayCandle = { t: number; o: number; h: number; l: number; c: number; verdict: Verdict | null; stacks: Stack[]; trend: 0 | Dir }   // null = no footprint
export type DayResult = {
  trades: Trade[]
  open: { label: string; at: string; entry: number; pts: number; move: number; pnl: number } | null    // the day isn't over yet
  orders: number      // every buy and sell, the way Zerodha's order book counts them: two for a closed trade
  points: number     // option points: the contract's own price
  moved: number      // the chart's full points, + in the trades' favour
  modelled: boolean  // the option's price is an estimate from the chart
  net: number; wins: number
  skipped: string[]
  lines: TradeLine[]
}
/** What the overlay posts to the Day results panel. */
export type DayMessage = {
  state: "ok" | "off" | "need-footprint" | "loading" | "intraday"
  symbol: string; res: string; date: string
  candles: number; covered: number       // closed candles of the day, and how many had a footprint
  result: DayResult | null
}

export function simulateDay(base: Quote, candles: DayCandle[], lines: Lines | null, doji: boolean, rules: DayRules, model: Partial<Model> = {}): DayResult {
  const st = fresh(1e12)
  Object.assign(st.prefs, model, { lines: true })
  const first = candles[0]?.t ?? 0
  Object.assign(st.prefs.auto, rules, { on: true, symbol: base.symbol, res: base.res, seen: first - 1, acted: first - 1, used: [], retested: [] })
  const skipped: string[] = []
  const nse = (base.tz || "Asia/Kolkata") === "Asia/Kolkata", res = resSeconds(base.res)
  const zones = standingZones(candles)
  const past = Infinity     // every candle here is closed: times are the candles' own, never the clock
  for (const [i, k] of candles.entries()) {
    const quote: Quote = { ...base, t: k.t, o: k.o, h: k.h, l: k.l, c: k.c }
    onQuote(st, quote, past)
    if (!k.verdict) continue
    // the starting line is known once the 09:16 candle has closed: nothing before 09:17 may use it. The day's open is known at once
    const known = !lines?.fromOpen && nse && fmtTime(k.t + res, base.tz || "Asia/Kolkata").slice(11, 16) < "09:17" ? null : lines
    const s = autoStep(st, { state: "ok", quote, candle: { ...k, prevT: candles[i - 1]?.t ?? null, verdict: k.verdict }, zones: zones[i], lines: known, doji, trend: k.trend }, past)
    if (s.note && !s.opened && !s.closed.length) skipped.push(s.note)
  }
  const p = st.positions[0]
  return {
    trades: st.trades,
    open: p ? { label: p.label, at: p.openedAt, entry: p.entry, pts: pricePoints(mtm(p), p.qty), move: round2(chartDir(p) * (p.lastUnder - p.entryUnder)), pnl: mtm(p) } : null,
    orders: st.fills.length,
    points: round2(st.trades.reduce((a, t) => a + tradePoints(t), 0)),
    moved: round2(st.trades.reduce((a, t) => a + t.points, 0)),
    modelled: classify(base).kind !== "options" && classify(base).kind !== "equity",
    net: round2(st.trades.reduce((a, t) => a + t.net, 0)),
    wins: st.trades.filter((t) => t.net > 0).length,
    skipped,
    lines: tradeLines(st).map((l, i) => ({ ...l, id: `day-${i + 1}`, sim: i + 1 })),
  }
}
