/**
 * Absorption: one side pushed hard (Delta ÷ Volume %) but price closed against it.
 *   Selling absorbed   delta at or under -minPct, yet the candle closed in the upper half of its range
 *   Buying absorbed    delta at or over  +minPct, yet the candle closed in the lower half of its range
 * The candle must also be busy: volume at least `minVolume` x the average of the candles before it.
 * Closed candles only, so a mark never appears and then goes away. It says what happened, not what comes next.
 */
import type { LayerCtx } from "@/components/charts/opening-lines"

import type { Flow } from "./bubbles"
import { DELTA_ROW, deltaPct, fmtPct } from "./delta.ts"
import type { FpCandle } from "./model"

export type AbsorptionRules = { minPct: number; minVolume: number }
export type Absorption = { time: number; side: "selling" | "buying"; pct: number; high: number; low: number }

const LOOK = 20        // candles the volume is compared with
const MIN_BEFORE = 5   // fewer than this say nothing about what is busy

type Candle = Pick<FpCandle, "time" | "live" | "high" | "low" | "close" | "buy" | "sell">

/** `before` holds the loaded candles of earlier days, oldest first; `candles` the active day's. */
export function findAbsorption(candles: Candle[], before: Flow[], r: AbsorptionRules): Absorption[] {
  const totals = [...before.map((b) => b.total), ...candles.map((c) => c.buy + c.sell)]
  return candles.flatMap((c, i): Absorption[] => {
    const at = before.length + i
    const past = totals.slice(Math.max(0, at - LOOK), at)
    const pct = deltaPct(c)
    if (c.live || pct == null || past.length < MIN_BEFORE || Math.abs(pct) < r.minPct) return []
    if (totals[at] < (r.minVolume * past.reduce((a, b) => a + b, 0)) / past.length) return []
    const mid = (c.high + c.low) / 2
    const side = pct < 0 && c.close > mid ? "selling" : pct > 0 && c.close < mid ? "buying" : null
    return side ? [{ time: c.time, side, pct, high: c.high, low: c.low }] : []
  })
}

/** Selling absorbed: green, under the candle. Buying absorbed: red, above it. Less text on narrow candles. */
export function renderAbsorption(ctx: LayerCtx, marks: Absorption[], spacing: number): string {
  const { toX, toY, w, col } = ctx
  let out = ""
  for (const m of marks) {
    const under = m.side === "selling"
    const x = toX(m.time), edge = toY(under ? m.low : m.high)
    if (x == null || edge == null || x < -spacing || x > w + spacing) continue
    const dir = under ? 1 : -1, tip = edge + 5 * dir
    const fill = col(under ? "--profit" : "--loss")
    out += `<path d="M${x} ${tip} L${x - 6} ${tip + 9 * dir} L${x + 6} ${tip + 9 * dir} Z" fill="${fill}" stroke="${col("--background")}"/>`
    const name = under ? "Selling absorbed" : "Buying absorbed"
    const lines = spacing >= 80 ? [name, fmtPct(m.pct)] : spacing >= 34 ? [fmtPct(m.pct, 0)] : []
    lines.forEach((t, i) => {
      const y = under ? tip + 21 + i * 12 : tip - 13 - (lines.length - 1 - i) * 12
      out += `<text x="${x}" y="${y}" text-anchor="middle" font-size="10" font-weight="600" font-family="Inter, system-ui" fill="${fill}" paint-order="stroke" stroke="${col("--background")}" stroke-width="3">${t}</text>`
    })
  }
  return out
}

export const TAG_ROW = 14   // px above the % row

/** The same marks on the Delta ÷ Volume % row: the candle's box gets an outline, with the mark on top of it. */
export function renderAbsorptionTags(ctx: LayerCtx, marks: Absorption[], spacing: number): string {
  const { toX, w, h, col } = ctx
  const y = h - DELTA_ROW
  let out = ""
  for (const m of marks) {
    const x = toX(m.time)
    if (x == null || x < -spacing || x > w + spacing) continue
    const under = m.side === "selling"
    const fill = col(under ? "--profit" : "--loss")
    out += `<rect x="${x - spacing / 2 + 0.5}" y="${y + 1}" width="${Math.max(1, spacing - 2)}" height="${DELTA_ROW - 2}" fill="none" stroke="${fill}" stroke-width="2"/>`
    out += `<text x="${x}" y="${y - 4}" text-anchor="middle" font-size="10" font-weight="600" font-family="Inter, system-ui" fill="${fill}" paint-order="stroke" stroke="${col("--background")}" stroke-width="3">${under ? "▲" : "▼"}${spacing >= 66 ? " Absorbed" : ""}</text>`
  }
  return out
}
