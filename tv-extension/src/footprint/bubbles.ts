/**
 * Footprint bubbles: one bubble per unusually busy candle, at the price row that traded the most.
 * Size = how unusual the candle is against the candles before it, colour = which side led.
 * The same rules as pine/footprint-bubbles.pine: change both together.
 */
import type { LayerCtx } from "@/components/charts/opening-lines"

import { fmtVol } from "./format.ts"
import type { FpCandle } from "./model"

export type Flow = { time: number; total: number; delta: number }
export type BubbleRules = {
  measure: "either" | "volume" | "delta"
  look: number                                        // candles to compare with
  small: number; medium: number; large: number        // percentiles
  balanced: number                                    // yellow when |delta| is under this % of the volume
  near: { start: number; step: number; band: number } | null   // only bubbles inside a level's band
}
export type Bubble = { time: number; live: boolean; price: number; tier: 1 | 2 | 3; side: "buy" | "sell" | "even"; total: number; delta: number }

/** Fewer earlier candles than this say nothing about what is unusual. */
export const MIN_BEFORE = 20

/** The share (0-100) of the earlier values that are at or below v: Pine's ta.percentrank. */
export function percentRank(before: number[], v: number) {
  return before.length ? (100 * before.filter((x) => x <= v).length) / before.length : 0
}

/** The middle of the busiest row: TradingView's own POC row when it sends one. */
export function busiestPrice(c: Pick<FpCandle, "rows" | "rowSize" | "poc">): number | null {
  if (!c.rows.length) return null
  const { poc } = c
  const own = poc == null ? undefined : c.rows.find((r) => poc >= r.price - 1e-6 && poc < r.price + c.rowSize - 1e-6)
  const row = own ?? c.rows.reduce((a, r) => (r.buy + r.sell > a.buy + a.sell ? r : a))
  return row.price + c.rowSize / 2
}

/** `before` holds the loaded candles of earlier days, oldest first; `candles` the active day's. */
export function findBubbles(candles: FpCandle[], before: Flow[], r: BubbleRules): Bubble[] {
  const flow: Flow[] = [...before, ...candles.map((c) => ({ time: c.time, total: c.buy + c.sell, delta: c.delta }))]
  const out: Bubble[] = []
  candles.forEach((c, i) => {
    const at = before.length + i
    const past = flow.slice(Math.max(0, at - r.look), at)
    const { total, delta } = flow[at]
    const price = busiestPrice(c)
    if (past.length < Math.min(MIN_BEFORE, r.look) || !(total > 0) || price == null) return
    const v = r.measure === "delta" ? 0 : percentRank(past.map((p) => p.total), total)
    const d = r.measure === "volume" ? 0 : percentRank(past.map((p) => Math.abs(p.delta)), Math.abs(delta))
    const rank = Math.max(v, d)
    if (rank < r.small) return
    if (r.near) {
      const { start, step, band } = r.near
      if (Math.abs(price - (start + Math.round((price - start) / step) * step)) > band) return
    }
    out.push({
      time: c.time, live: c.live, price, total, delta,
      tier: rank >= r.large ? 3 : rank >= r.medium ? 2 : 1,
      side: Math.abs(delta) < (total * r.balanced) / 100 ? "even" : delta > 0 ? "buy" : "sell",
    })
  })
  return out
}

const RADIUS = { 1: 8, 2: 13, 3: 20 }

export function renderBubbles(ctx: LayerCtx, bubbles: Bubble[], o: { size: number; label: "volume" | "delta" | "both" | "none" }) {
  const { toX, toY, w, h, col } = ctx
  const fills = { buy: col("--profit"), sell: col("--loss"), even: col("--level") }
  let out = ""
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
  return out
}
