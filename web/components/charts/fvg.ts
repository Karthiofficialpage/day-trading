/**
 * Fair value gaps (FVG): a 3-candle imbalance.
 *   Bullish: candle 3's low is above candle 1's high -> gap = [c1.high, c3.low]
 *   Bearish: candle 3's high is below candle 1's low -> gap = [c3.high, c1.low]
 * A gap is tracked forward: it shrinks as price trades into it and is "filled" once price
 * crosses all the way through. Patterns that span two sessions are ignored (those are opening gaps).
 */
import type { Bar } from "@/lib/api"

export type Fvg = {
  bull: boolean
  start: number // time of the middle candle
  top: number
  bottom: number
  left: number // unfilled part still open: [bottom, left] for bull, [left, top] for bear
  filledAt: number | null
  size: number
}

const DAY = 86400

export function detectFvgs(bars: Bar[], minSize?: number): Fvg[] {
  if (bars.length < 3) return []
  // default minimum: 25% of the median candle range, so tiny gaps don't clutter the chart
  if (minSize == null) {
    const r = bars.slice(-500).map((b) => b.high - b.low).sort((a, b) => a - b)
    minSize = (r[Math.floor(r.length / 2)] || 0) * 0.25
  }
  const out: Fvg[] = []
  for (let i = 2; i < bars.length; i++) {
    const a = bars[i - 2], b = bars[i - 1], c = bars[i]
    if (Math.floor(a.time / DAY) !== Math.floor(c.time / DAY)) continue
    if (c.low > a.high && c.low - a.high >= minSize) {
      out.push({ bull: true, start: b.time, bottom: a.high, top: c.low, left: c.low, filledAt: null, size: c.low - a.high })
    } else if (c.high < a.low && a.low - c.high >= minSize) {
      out.push({ bull: false, start: b.time, bottom: c.high, top: a.low, left: c.high, filledAt: null, size: a.low - c.high })
    }
  }
  // walk forward from each gap's third candle to see how much of it got filled
  let gi = 0
  const open: { g: Fvg; from: number }[] = []
  const startIdx = new Map(bars.map((b, i) => [b.time, i]))
  const sorted = out.slice().sort((x, y) => x.start - y.start)
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]
    for (let k = open.length - 1; k >= 0; k--) {
      const { g, from } = open[k]
      if (i <= from) continue
      if (g.bull) {
        if (bar.low <= g.bottom) {
          g.left = g.bottom
          g.filledAt = bar.time
          open.splice(k, 1)
        } else if (bar.low < g.left) g.left = bar.low
      } else {
        if (bar.high >= g.top) {
          g.left = g.top
          g.filledAt = bar.time
          open.splice(k, 1)
        } else if (bar.high > g.left) g.left = bar.high
      }
    }
    while (gi < sorted.length && sorted[gi].start === bar.time) {
      open.push({ g: sorted[gi], from: (startIdx.get(bar.time) ?? i) + 1 })
      gi++
    }
  }
  return out
}

export function renderFvgs(
  gaps: Fvg[],
  toX: (time: number) => number | null,
  toY: (price: number) => number | null,
  w: number,
  opts: { hideFilled: boolean; bull: string; bear: string; bg: string },
) {
  let out = ""
  for (const g of gaps) {
    if (opts.hideFilled && g.filledAt != null) continue
    const x0 = toX(g.start)
    if (x0 == null || x0 > w) continue
    const x1 = g.filledAt != null ? toX(g.filledAt) ?? w : w
    if (x1 < 0) continue
    const col = g.bull ? opts.bull : opts.bear
    const yt = toY(g.top), yb = toY(g.bottom)
    if (yt == null || yb == null) continue
    const filled = g.filledAt != null
    const width = Math.max(2, x1 - x0)
    // whole gap, faint
    out += `<rect x="${x0}" y="${Math.min(yt, yb)}" width="${width}" height="${Math.max(1, Math.abs(yb - yt))}" fill="${col}" fill-opacity="${filled ? 0.06 : 0.1}" stroke="${col}" stroke-opacity="${filled ? 0.25 : 0.5}" stroke-width="1" ${filled ? 'stroke-dasharray="3 3"' : ""}/>`
    // the part that is still unfilled, stronger
    if (!filled) {
      const yl = toY(g.left)
      if (yl != null) {
        const y1 = g.bull ? yl : yb
        const y2 = g.bull ? yb : yl
        out += `<rect x="${x0}" y="${Math.min(y1, y2)}" width="${width}" height="${Math.max(1, Math.abs(y2 - y1))}" fill="${col}" fill-opacity="0.18"/>`
      }
    }
    if (Math.abs(yb - yt) >= 9 && width >= 30) {
      out += `<text x="${x0 + 3}" y="${Math.min(yt, yb) + 10}" font-size="9" font-family="Inter, system-ui" fill="${col}" paint-order="stroke" stroke="${opts.bg}" stroke-width="2">${g.bull ? "FVG ▲" : "FVG ▼"} ${g.size.toFixed(1)}</text>`
    }
  }
  return out
}
