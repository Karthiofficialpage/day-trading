/**
 * Delta as a share of volume: (buys - sells) / (buys + sells) x 100, one cell per candle, in a row along
 * the bottom of the price pane so it sits right on top of TradingView's own Volume / Delta table.
 * +100% = every contract was a buy, -100% = every one a sell, near 0% = both sides even.
 */
import type { LayerCtx } from "@/components/charts/opening-lines"

import type { FpCandle } from "./model"

export const DELTA_ROW = 20   // px

/** null when nothing traded: 0 / 0 is not "balanced". */
export function deltaPct(c: Pick<FpCandle, "buy" | "sell">): number | null {
  const volume = c.buy + c.sell
  return volume > 0 ? ((c.buy - c.sell) / volume) * 100 : null
}

export function fmtPct(pct: number, digits = 1): string {
  const size = Math.abs(pct).toFixed(digits)
  return `${Number(size) === 0 ? "" : pct > 0 ? "+" : "−"}${size}%`
}

/** The full number when a candle is wide enough, a whole number when narrower, then only the colour. */
export function renderDeltaRow(ctx: LayerCtx, candles: Pick<FpCandle, "time" | "buy" | "sell">[], spacing: number): string {
  const { toX, w, h, col } = ctx
  const y = h - DELTA_ROW
  let out = ""
  for (const c of candles) {
    const x = toX(c.time), pct = deltaPct(c)
    if (x == null || pct == null || x < -spacing || x > w + spacing) continue
    const left = x - spacing / 2
    const fill = col(pct > 0 ? "--profit" : pct < 0 ? "--loss" : "--muted-foreground")
    const strength = 0.2 + 0.4 * Math.min(1, Math.abs(pct) / 50)   // stronger colour = more one-sided
    out += `<rect x="${left}" y="${y}" width="${spacing}" height="${DELTA_ROW}" fill="${col("--background")}"/>`
    out += `<rect x="${left}" y="${y}" width="${Math.max(1, spacing - 1)}" height="${DELTA_ROW}" fill="${fill}" fill-opacity="${strength.toFixed(2)}"/>`
    const text = spacing >= 48 ? fmtPct(pct) : spacing >= 34 ? fmtPct(pct, 0) : ""
    if (text) out += `<text x="${x}" y="${y + 14}" text-anchor="middle" font-size="11" font-weight="600" font-family="Inter, system-ui" fill="${col("--foreground")}">${text}</text>`
  }
  return out
}
