/**
 * Value area on the chart: the profile each day trades against (yesterday's, or today's developing one),
 * drawn sideways from the day's first candle, with POC, VAH and VAL lines across the day.
 */
import type { LayerCtx } from "@/components/charts/opening-lines"
import type { ToolboxSettings } from "@/lib/toolbox"

export type ValueProfile = {
  date: string; source: string; mode: "prev_day" | "developing"
  poc: number; vah: number; val: number; bucket: number
  rows: { price: number; count: number }[]
  minutes: number; start_chart: number; end_chart: number
}

const DAY = 86400
const fmt = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const text = (x: number, y: number, s: string, fill: string, bg: string, anchor = "end", size = 10, weight = 500) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" font-family="Inter, system-ui" text-anchor="${anchor}" fill="${fill}" paint-order="stroke" stroke="${bg}" stroke-width="3">${s}</text>`

export function renderValueArea(ctx: LayerCtx, profiles: ValueProfile[], t: ToolboxSettings["trade"], lastDayOnly: boolean) {
  if (!(t.vaLines || t.vaBars) || !profiles.length || !ctx.bars.length) return ""
  const { bars, toX, toY, w, col } = ctx
  const bg = col("--background")
  const c = col("--value")
  const lastTime = bars[bars.length - 1].time
  const lastDay = ctx.day ?? Math.floor(lastTime / DAY)
  let out = ""
  for (const p of profiles) {
    const day = Math.floor(p.start_chart / DAY)
    if (lastDayOnly && day !== lastDay) continue
    const x0 = toX(p.start_chart)
    const x1 = toX(day === lastDay ? p.end_chart : Math.min(p.end_chart, lastTime))   // the traded day runs to 15:30
    if (x0 == null || x1 == null || x1 < 0 || x0 > w) continue
    const right = Math.min(w, x1)
    if (right <= x0) continue
    const yH = toY(p.vah), yL = toY(p.val), yP = toY(p.poc)
    if (yH == null || yL == null || yP == null) continue
    if (t.vaBars) {
      const max = Math.max(...p.rows.map((r) => r.count))
      const width = Math.max(40, (right - x0) * 0.22)
      for (const r of p.rows) {
        const yt = toY(r.price + p.bucket), yb = toY(r.price)
        if (yt == null || yb == null) continue
        const inVa = r.price >= p.val && r.price < p.vah
        const isPoc = p.poc > r.price && p.poc < r.price + p.bucket
        out += `<rect x="${x0}" y="${yt}" width="${(r.count / max) * width}" height="${Math.max(1, yb - yt - 0.5)}" fill="${c}" fill-opacity="${isPoc ? 0.6 : inVa ? 0.3 : 0.12}"/>`
      }
    }
    if (t.vaLines) {
      out += `<rect x="${x0}" y="${yH}" width="${right - x0}" height="${yL - yH}" fill="${c}" fill-opacity="0.05"/>`
      out += `<line x1="${x0}" x2="${right}" y1="${yH}" y2="${yH}" stroke="${c}" stroke-width="1" stroke-dasharray="5 3"/>`
      out += `<line x1="${x0}" x2="${right}" y1="${yL}" y2="${yL}" stroke="${c}" stroke-width="1" stroke-dasharray="5 3"/>`
      out += `<line x1="${x0}" x2="${right}" y1="${yP}" y2="${yP}" stroke="${c}" stroke-width="1.5"/>`
      const src = p.mode === "prev_day" ? ` (${p.source.slice(5)})` : " (today)"
      out += text(right - 4, yH - 4, `VAH ${fmt(p.vah)}`, c, bg)
      out += text(right - 4, yP - 4, `POC ${fmt(p.poc)}${src}`, c, bg, "end", 10, 600)
      out += text(right - 4, yL + 12, `VAL ${fmt(p.val)}`, c, bg)
    }
  }
  return out
}
