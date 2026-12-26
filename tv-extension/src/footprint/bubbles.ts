/**
 * Footprint bubbles: one bubble per unusually busy candle, at the price row the leading side won by the most.
 * Size = how unusual the candle is against the candles before it. Colour = the side that led, only when the
 * candle closed that way too; otherwise yellow. An arrow marks the later candle that closed beyond the bubble's
 * candle. It is drawn on that later candle, never on the bubble, so it cannot be mistaken for a prediction.
 * The same rules as pine/footprint-bubbles.pine: change both together.
 */
import type { LayerCtx } from "@/components/charts/opening-lines"

import { fmtVol } from "./format.ts"
import type { FpCandle } from "./model"

export type Flow = { time: number; total: number; delta: number }
export type BubbleRules = {
  measure: "either" | "volume" | "delta"
  look: number                                        // candles to compare with
  three: boolean                                      // must stand out in 2 of 3 windows: a fifth, a half and all of look
  small: number; medium: number; large: number        // percentiles
  balanced: number                                    // yellow when |delta| is under this % of the volume
  place: "strong" | "edge" | "poc"                    // strongest row of the leading side, candle high / low, busiest row
  wait: number                                        // candles a bubble waits for a break
  near: { start: number; step: number; band: number } | null   // only bubbles inside a level's band
}
export type Bubble = { time: number; live: boolean; price: number; tier: 1 | 2 | 3; side: "buy" | "sell" | "mixed"; total: number; delta: number
  broke: { time: number; close: number; up: boolean } | null
}

/** Fewer earlier candles than this say nothing about what is unusual. */
export const MIN_BEFORE = 20

/** The share (0-100) of the earlier values that are at or below v: Pine's ta.percentrank. */
export function percentRank(before: number[], v: number) {
  return before.length ? (100 * before.filter((x) => x <= v).length) / before.length : 0
}

/** With three windows, the middle of the three ranks: at or past a percentile exactly when 2 of the 3 are. */
function rankOf(past: number[], v: number, look: number, three: boolean) {
  if (!three) return percentRank(past, v)
  return [0.2, 0.5, 1].map((f) => percentRank(past.slice(-Math.max(1, Math.round(look * f))), v)).sort((a, b) => a - b)[1]
}

/** The middle of the busiest row: TradingView's own POC row when it sends one. */
export function busiestPrice(c: Pick<FpCandle, "rows" | "rowSize" | "poc">): number | null {
  if (!c.rows.length) return null
  const { poc } = c
  const own = poc == null ? undefined : c.rows.find((r) => poc >= r.price - 1e-6 && poc < r.price + c.rowSize - 1e-6)
  const row = own ?? c.rows.reduce((a, r) => (r.buy + r.sell > a.buy + a.sell ? r : a))
  return row.price + c.rowSize / 2
}

/** The middle of the row the leading side won by the most (the lower one of two equals); the busiest row with no leader. */
export function strongestPrice(c: Pick<FpCandle, "rows" | "rowSize" | "poc" | "delta">): number | null {
  const lead = Math.sign(c.delta)
  if (!lead || !c.rows.length) return busiestPrice(c)
  const row = c.rows.reduce((a, r) => ((r.buy - r.sell) * lead > (a.buy - a.sell) * lead ? r : a))   // rows run low to high
  return row.price + c.rowSize / 2
}

/** The first closed candle after i, within `wait`, that closed beyond candle i's high or low. */
function firstBreak(candles: FpCandle[], i: number, wait: number): Bubble["broke"] {
  const { high, low, live } = candles[i]
  if (live) return null
  for (const k of candles.slice(i + 1, i + 1 + wait)) {
    if (k.live) break
    if (k.close > high || k.close < low) return { time: k.time, close: k.close, up: k.close > high }
  }
  return null
}

/** `before` holds the loaded candles of earlier days, oldest first; `candles` the active day's. */
export function findBubbles(candles: FpCandle[], before: Flow[], r: BubbleRules): Bubble[] {
  const flow: Flow[] = [...before, ...candles.map((c) => ({ time: c.time, total: c.buy + c.sell, delta: c.delta }))]
  const out: Bubble[] = []
  candles.forEach((c, i) => {
    const at = before.length + i
    const past = flow.slice(Math.max(0, at - r.look), at)
    const { total, delta } = flow[at]
    const even = !delta || Math.abs(delta) < (total * r.balanced) / 100
    const side = even || Math.sign(delta) !== Math.sign(c.close - c.open) ? "mixed" : delta > 0 ? "buy" : "sell"
    const price = r.place === "edge" ? (side === "sell" ? c.high : c.low) : r.place === "poc" ? busiestPrice(c) : strongestPrice(c)
    if (past.length < Math.min(MIN_BEFORE, r.look) || !(total > 0) || price == null) return
    const v = r.measure === "delta" ? 0 : rankOf(past.map((p) => p.total), total, r.look, r.three)
    const d = r.measure === "volume" ? 0 : rankOf(past.map((p) => Math.abs(p.delta)), Math.abs(delta), r.look, r.three)
    const rank = Math.max(v, d)
    if (rank < r.small) return
    if (r.near) {
      const { start, step, band } = r.near
      if (Math.abs(price - (start + Math.round((price - start) / step) * step)) > band) return
    }
    out.push({
      time: c.time, live: c.live, price, total, delta,
      tier: rank >= r.large ? 3 : rank >= r.medium ? 2 : 1,
      side, broke: firstBreak(candles, i, r.wait),
    })
  })
  return out
}

const RADIUS = { 1: 8, 2: 13, 3: 20 }

export function renderBubbles(ctx: LayerCtx, bubbles: Bubble[], o: { size: number; label: "volume" | "delta" | "both" | "none"; arrows: "big" | "all" | "off" }) {
  const { toX, toY, w, h, col } = ctx
  const fills = { buy: col("--profit"), sell: col("--loss"), mixed: col("--level") }
  let out = ""
  // under the bubbles: a dotted line in the bubble's colour to the candle that broke, ending in an arrow
  const heads = new Map<string, string>()      // several bubbles can break on one candle: one arrow each way
  for (const b of bubbles) {
    if (!b.broke || o.arrows === "off" || (o.arrows === "big" && b.tier === 1)) continue
    const x1 = toX(b.time), y1 = toY(b.price), x2 = toX(b.broke.time), y2 = toY(b.broke.close)
    if (x1 == null || y1 == null || x2 == null || y2 == null || x2 < 0 || x1 > w) continue
    out += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${fills[b.side]}" stroke-width="1.5" stroke-dasharray="2 3"/>`
    heads.set(`${b.broke.time}${b.broke.up}`, `<path class="nselab-broke" d="M${x2 - 6} ${y2} L${x2 + 6} ${y2} L${x2} ${y2 + (b.broke.up ? -10 : 10)} Z" fill="${col(b.broke.up ? "--profit" : "--loss")}" stroke="${col("--background")}"/>`)
  }
  // big ones first, so a small one on top of them stays visible
  for (const b of [...bubbles].sort((x, y) => y.tier - x.tier)) {
    const x = toX(b.time), y = toY(b.price)
    const r = (RADIUS[b.tier] * o.size) / 100
    if (x == null || y == null || x < -r || x > w + r || y < -r || y > h + r) continue
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="${fills[b.side]}" fill-opacity="0.6" stroke="${fills[b.side]}"${b.live ? ' stroke-dasharray="3 3"' : ""}/>`
    const v = fmtVol(b.total), d = (b.delta > 0 ? "+" : "") + fmtVol(b.delta)
    const text = o.label === "none" ? [] : o.label === "volume" ? [v] : o.label === "delta" ? [d] : [v, d]
    const size = b.tier === 3 ? 10 : 9
    // a number that does not fit its bubble would only cover the candles
    if (Math.max(0, ...text.map((t) => t.length)) * size * 0.55 > 2 * r || text.length * size > 2 * r) continue
    text.forEach((t, i) => {
      out += `<text x="${x}" y="${y + size * 0.35 + (i - (text.length - 1) / 2) * (size + 1)}" text-anchor="middle" font-size="${size}" font-weight="600" font-family="Inter, system-ui" fill="${col("--foreground")}">${t}</text>`
    })
  }
  return out + [...heads.values()].join("")
}
