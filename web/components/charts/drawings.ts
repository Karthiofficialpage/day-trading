/**
 * Drawing tools for lightweight-charts, rendered as an SVG layer above the chart.
 * Points are stored as (time, price) so drawings survive zoom, scroll and timeframe changes.
 */
import type { IChartApi, ISeriesApi, Logical } from "lightweight-charts"

import type { Bar } from "@/lib/api"

export type ToolType =
  | "cursor"
  | "trend"
  | "ray"
  | "hline"
  | "hray"
  | "vline"
  | "rect"
  | "fib"
  | "measure"
  | "vprofile"
  | "long"
  | "short"
  | "tsl"
  | "text"

export type Point = { time: number; price: number }
export type Drawing = { id: string; type: Exclude<ToolType, "cursor">; points: Point[]; color: string; text?: string }

export const ONE_CLICK: ToolType[] = ["hline", "hray", "vline", "text"]
export const RISK_TOOLS: ToolType[] = ["long", "short", "tsl"]

export type RiskStatus = { state: "open" | "target" | "stop" | "pending"; at?: number; exit?: number; now?: number }

/** Direction, entry, stop and target of a risk drawing (2-point drawings get a 2R target). */
export function riskLevels(d: Drawing) {
  const entry = d.points[0].price
  const stop = d.points[1]?.price ?? entry
  const long = d.type === "long" ? true : d.type === "short" ? false : stop <= entry
  const risk = Math.abs(entry - stop)
  const target = d.points[2]?.price ?? (long ? entry + 2 * risk : entry - 2 * risk)
  return { long, entry, stop, target, risk, reward: Math.abs(target - entry) }
}

/** Walk the bars after the entry: which level was touched first? (Stop wins a tie inside one bar.) */
export function riskStatus(d: Drawing, bars: Bar[]): RiskStatus {
  const { long, stop, target } = riskLevels(d)
  const t0 = d.points[0].time
  let i = 0
  let lo = 0, hi = bars.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (bars[mid].time <= t0) lo = mid + 1
    else hi = mid
  }
  i = lo
  if (i >= bars.length) return { state: "pending" }
  for (; i < bars.length; i++) {
    const b = bars[i]
    const hitStop = long ? b.low <= stop : b.high >= stop
    const hitTarget = long ? b.high >= target : b.low <= target
    if (hitStop) return { state: "stop", at: b.time, exit: stop }
    if (hitTarget) return { state: "target", at: b.time, exit: target }
  }
  return { state: "open", now: bars[bars.length - 1].close, at: bars[bars.length - 1].time }
}
export type VProfileRow = { lo: number; hi: number; up: number; down: number }
export type VProfile = {
  rows: VProfileRow[]; poc: number; vah: number; val: number; high: number; low: number
  total: number; byVolume: boolean; bars: number; pocRow: number; vaFrom: number; vaTo: number
}

const VP_ROWS = 24
const vpCache = new WeakMap<Bar[], Map<string, VProfile | null>>()

/**
 * Fixed range volume profile of the bars between two times. Each bar's volume is spread evenly over its
 * high-low range; up candles (close >= open) count as buying, down candles as selling. Bars without volume
 * (index data) fall back to time at price: every bar weighs the same. Value area = 70% around the POC.
 */
export function volumeProfile(bars: Bar[], t0: number, t1: number, rows = VP_ROWS): VProfile | null {
  if (t0 > t1) [t0, t1] = [t1, t0]
  const key = `${t0}|${t1}|${rows}|${bars.length}|${bars.at(-1)?.time}|${bars.at(-1)?.close}|${bars.at(-1)?.volume}`
  let cache = vpCache.get(bars)
  if (!cache) vpCache.set(bars, (cache = new Map()))
  if (cache.has(key)) return cache.get(key)!
  let lo = 0, hi = bars.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (bars[mid].time < t0) lo = mid + 1
    else hi = mid
  }
  const sel: Bar[] = []
  for (let i = lo; i < bars.length && bars[i].time <= t1; i++) sel.push(bars[i])
  let out: VProfile | null = null
  if (sel.length) {
    const byVolume = sel.some((b) => (b.volume ?? 0) > 0)
    const high = Math.max(...sel.map((b) => b.high))
    const low = Math.min(...sel.map((b) => b.low))
    const n = high > low ? rows : 1
    const step = (high - low) / n || 1
    const rs: VProfileRow[] = Array.from({ length: n }, (_, i) => ({ lo: low + i * step, hi: low + (i + 1) * step, up: 0, down: 0 }))
    for (const b of sel) {
      const v = byVolume ? b.volume ?? 0 : 1
      if (!v) continue
      const side = b.close >= b.open ? "up" : "down"
      const range = b.high - b.low
      if (!range) {
        rs[Math.min(n - 1, Math.floor((b.close - low) / step))][side] += v
        continue
      }
      const i0 = Math.max(0, Math.floor((b.low - low) / step))
      const i1 = Math.min(n - 1, Math.floor((b.high - low) / step))
      for (let i = i0; i <= i1; i++) {
        const overlap = Math.min(b.high, rs[i].hi) - Math.max(b.low, rs[i].lo)
        if (overlap > 0) rs[i][side] += (v * overlap) / range
      }
    }
    const tot = rs.map((r) => r.up + r.down)
    const total = tot.reduce((a, b) => a + b, 0)
    let pocRow = 0
    tot.forEach((t, i) => { if (t > tot[pocRow]) pocRow = i })
    // grow the value area from the POC, one row at a time towards the heavier side, until it holds 70%
    let a = pocRow, z = pocRow, acc = tot[pocRow]
    while (acc < total * 0.7 && (a > 0 || z < n - 1)) {
      const below = a > 0 ? tot[a - 1] : -1
      const above = z < n - 1 ? tot[z + 1] : -1
      if (above >= below) acc += tot[++z]
      else acc += tot[--a]
    }
    out = {
      rows: rs, total, byVolume, bars: sel.length, high, low, pocRow, vaFrom: a, vaTo: z,
      poc: (rs[pocRow].lo + rs[pocRow].hi) / 2, val: rs[a].lo, vah: rs[z].hi,
    }
  }
  if (cache.size > 200) cache.clear()
  cache.set(key, out)
  return out
}

const compact = (v: number) => Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(v)

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
export const COLORS = ["--buy", "--sell", "--profit", "--loss", "--foreground"]

type Px = { x: number; y: number }

/** Maps (time, price) <-> pixels, including times between bars and beyond the last bar. */
export class Mapper {
  constructor(
    private chart: IChartApi,
    private series: ISeriesApi<"Candlestick">,
    private times: number[],
  ) {}

  private step() {
    const t = this.times
    if (t.length < 2) return 60
    const d: number[] = []
    for (let i = Math.max(1, t.length - 50); i < t.length; i++) d.push(t[i] - t[i - 1])
    d.sort((a, b) => a - b)
    return d[Math.floor(d.length / 2)] || 60
  }

  timeToLogical(time: number): number {
    const t = this.times
    if (!t.length) return 0
    if (time <= t[0]) return (time - t[0]) / this.step()
    if (time >= t[t.length - 1]) return t.length - 1 + (time - t[t.length - 1]) / this.step()
    let lo = 0
    let hi = t.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (t[mid] <= time) lo = mid
      else hi = mid
    }
    return lo + (time - t[lo]) / (t[hi] - t[lo])
  }

  logicalToTime(l: number): number {
    const t = this.times
    if (!t.length) return 0
    if (l <= 0) return t[0] + l * this.step()
    if (l >= t.length - 1) return t[t.length - 1] + (l - (t.length - 1)) * this.step()
    const i = Math.floor(l)
    return t[i] + (l - i) * (t[i + 1] - t[i])
  }

  /** Pixel x of a time. Times between two candles (a 1-minute signal on a 3-minute chart) land between them:
   * the chart's logicalToCoordinate only places whole candle indexes and returns 0 for a fractional one. */
  timeToX(time: number): number | null {
    const ts = this.chart.timeScale()
    const l = this.timeToLogical(time)
    const i = Math.floor(l)
    const x0 = ts.logicalToCoordinate(i as Logical)
    if (x0 == null || l === i) return x0
    const x1 = ts.logicalToCoordinate((i + 1) as Logical)
    return x1 == null ? x0 : x0 + (l - i) * (x1 - x0)
  }

  toPx(p: Point): Px | null {
    const x = this.timeToX(p.time)
    const y = this.series.priceToCoordinate(p.price)
    return x == null || y == null ? null : { x, y }
  }

  fromPx(x: number, y: number, bars: Bar[] | null): Point | null {
    let l = this.chart.timeScale().coordinateToLogical(x)
    const raw = this.series.coordinateToPrice(y)
    if (l == null || raw == null) return null
    let price: number = raw
    if (bars) {
      // magnet: snap to the nearest bar, and to its open/high/low/close when within 14px of it
      l = Math.round(l) as Logical
      const b = bars[Math.max(0, Math.min(bars.length - 1, l))]
      if (b) {
        let best: number | null = null
        let bestDist = 14
        for (const c of [b.open, b.high, b.low, b.close]) {
          const cy = this.series.priceToCoordinate(c)
          if (cy != null && Math.abs(cy - y) < bestDist) {
            bestDist = Math.abs(cy - y)
            best = c
          }
        }
        if (best != null) price = best
      }
    }
    return { time: Math.round(this.logicalToTime(l)), price: Math.round(price * 100) / 100 }
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
const fmt = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function label(x: number, y: number, text: string, color: string, anchor: "start" | "end" | "middle" = "start") {
  return `<text x="${x}" y="${y}" fill="${color}" font-size="11" font-family="Inter, system-ui" text-anchor="${anchor}" paint-order="stroke" stroke="var(--background)" stroke-width="3">${esc(text)}</text>`
}

/** Extend a line from a through b until it leaves the w x h box. */
function extend(a: Px, b: Px, w: number, h: number): Px {
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (!dx && !dy) return b
  let t = Infinity
  if (dx > 0) t = Math.min(t, (w - a.x) / dx)
  if (dx < 0) t = Math.min(t, -a.x / dx)
  if (dy > 0) t = Math.min(t, (h - a.y) / dy)
  if (dy < 0) t = Math.min(t, -a.y / dy)
  return { x: a.x + dx * t, y: a.y + dy * t }
}

/** SVG markup for one drawing. Every shape gets a wide invisible "hit" stroke for selecting. */
export function renderDrawing(
  d: Drawing,
  m: Mapper,
  w: number,
  h: number,
  color: (v: string) => string,
  selected: boolean,
  opts: { lotSize: number; bars: Bar[] },
): string {
  const c = color(d.color)
  const pts = d.points.map((p) => m.toPx(p))
  if (pts.some((p) => !p)) return ""
  const [a, b] = pts as Px[]
  const hit = (path: string) =>
    `<path d="${path}" stroke="transparent" stroke-width="12" fill="none" data-id="${d.id}" data-part="body" style="pointer-events:stroke;cursor:move"/>`
  const line = (p: Px, q: Px, extra = "") => `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${c}" stroke-width="${selected ? 2 : 1.5}" ${extra}/>`
  let out = ""
  switch (d.type) {
    case "trend":
      out = line(a, b) + hit(`M${a.x},${a.y}L${b.x},${b.y}`)
      break
    case "ray": {
      const e = extend(a, b, w, h)
      out = line(a, e) + hit(`M${a.x},${a.y}L${e.x},${e.y}`)
      break
    }
    case "hline":
      out = line({ x: 0, y: a.y }, { x: w, y: a.y }) + label(w - 6, a.y - 5, fmt(d.points[0].price), c, "end") + hit(`M0,${a.y}L${w},${a.y}`)
      break
    case "hray":
      out = line(a, { x: w, y: a.y }) + label(w - 6, a.y - 5, fmt(d.points[0].price), c, "end") + hit(`M${a.x},${a.y}L${w},${a.y}`)
      break
    case "vline":
      out = line({ x: a.x, y: 0 }, { x: a.x, y: h }) + hit(`M${a.x},0L${a.x},${h}`)
      break
    case "rect": {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), rw = Math.abs(a.x - b.x), rh = Math.abs(a.y - b.y)
      out = `<rect x="${x}" y="${y}" width="${rw}" height="${rh}" fill="${c}" fill-opacity="0.12" stroke="${c}" stroke-width="${selected ? 2 : 1}"/>` +
        hit(`M${x},${y}h${rw}v${rh}h${-rw}Z`)
      break
    }
    case "fib": {
      const p0 = d.points[0].price, p1 = d.points[1].price
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x)
      for (const lv of FIB_LEVELS) {
        const price = p1 + (p0 - p1) * lv
        const y = m.toPx({ time: d.points[0].time, price })?.y
        if (y == null) continue
        out += line({ x: x0, y }, { x: x1, y }, `stroke-opacity="${lv === 0 || lv === 1 ? 1 : 0.7}"`)
        out += label(x0 + 4, y - 4, `${lv} · ${fmt(price)}`, c)
      }
      out += line(a, b, 'stroke-dasharray="4 4" stroke-opacity="0.5"') + hit(`M${a.x},${a.y}L${b.x},${b.y}M${x0},${a.y}L${x1},${a.y}M${x0},${b.y}L${x1},${b.y}`)
      break
    }
    case "measure": {
      const dp = d.points[1].price - d.points[0].price
      const pct = (dp / d.points[0].price) * 100
      const bars = Math.round(Math.abs(m.timeToLogical(d.points[1].time) - m.timeToLogical(d.points[0].time)))
      const mins = Math.round(Math.abs(d.points[1].time - d.points[0].time) / 60)
      const up = dp >= 0
      const mc = color(up ? "--profit" : "--loss")
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), rw = Math.abs(a.x - b.x), rh = Math.abs(a.y - b.y)
      out = `<rect x="${x}" y="${y}" width="${rw}" height="${rh}" fill="${mc}" fill-opacity="0.12"/>` +
        line({ x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, `stroke="${mc}"`) +
        label((a.x + b.x) / 2, (up ? y : y + rh) + (up ? -8 : 16), `${up ? "+" : ""}${fmt(dp)} (${up ? "+" : ""}${pct.toFixed(2)}%) · ${bars} bars · ${mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`}`, mc, "middle") +
        hit(`M${x},${y}h${rw}v${rh}h${-rw}Z`)
      break
    }
    case "vprofile": {
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x)
      const vp = volumeProfile(opts.bars, d.points[0].time, d.points[1].time)
      const yOf = (p: number) => m.toPx({ time: d.points[0].time, price: p })?.y
      if (!vp) {
        // nothing traded in the range yet: just the span
        const y = Math.min(a.y, b.y), rh = Math.max(12, Math.abs(a.y - b.y))
        out = `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${rh}" fill="${c}" fill-opacity="0.06" stroke="${c}" stroke-dasharray="4 3"/>` +
          label((x0 + x1) / 2, y - 6, "No bars in range", c, "middle") + hit(`M${x0},${y}h${x1 - x0}v${rh}h${x0 - x1}Z`)
        break
      }
      const yH = yOf(vp.high), yL = yOf(vp.low)
      if (yH == null || yL == null) break
      const span = Math.max(1, x1 - x0)
      const maxW = Math.max(60, span * 0.7)
      const max = Math.max(...vp.rows.map((r) => r.up + r.down)) || 1
      const g = color("--profit"), r = color("--loss")
      out += `<rect x="${x0}" y="${yH}" width="${span}" height="${yL - yH}" fill="${c}" fill-opacity="0.04" stroke="${c}" stroke-opacity="0.45" stroke-dasharray="4 3"/>`
      vp.rows.forEach((row, i) => {
        const yt = yOf(row.hi), yb = yOf(row.lo)
        if (yt == null || yb == null) return
        const hgt = Math.max(1, yb - yt - 1)
        const inVa = i >= vp.vaFrom && i <= vp.vaTo
        const op = i === vp.pocRow ? 0.75 : inVa ? 0.5 : 0.22
        const wu = (row.up / max) * maxW, wd = (row.down / max) * maxW
        if (wu > 0) out += `<rect x="${x0}" y="${yt + 0.5}" width="${wu}" height="${hgt}" fill="${g}" fill-opacity="${op}"/>`
        if (wd > 0) out += `<rect x="${x0 + wu}" y="${yt + 0.5}" width="${wd}" height="${hgt}" fill="${r}" fill-opacity="${op}"/>`
      })
      const yP = yOf(vp.poc), yVH = yOf(vp.vah), yVL = yOf(vp.val)
      const xr = Math.max(x1, x0 + maxW)
      if (yVH != null) out += line({ x: x0, y: yVH }, { x: xr, y: yVH }, 'stroke-dasharray="5 3" stroke-opacity="0.8"') + label(xr + 4, yVH + 4, `VAH ${fmt(vp.vah)}`, c)
      if (yVL != null) out += line({ x: x0, y: yVL }, { x: xr, y: yVL }, 'stroke-dasharray="5 3" stroke-opacity="0.8"') + label(xr + 4, yVL + 4, `VAL ${fmt(vp.val)}`, c)
      if (yP != null) out += line({ x: x0, y: yP }, { x: xr, y: yP }, 'stroke-width="2"') + label(xr + 4, yP + 4, `POC ${fmt(vp.poc)}`, c)
      const up = vp.rows.reduce((s, x) => s + x.up, 0)
      const what = vp.byVolume
        ? `Vol ${compact(vp.total)} · buy ${Math.round((up / (vp.total || 1)) * 100)}%`
        : "Time at price (no volume)"
      out += label(x0 + 2, yH - 6, `${vp.bars} bars · ${what}`, c)
      out += hit(`M${x0},${yH}h${span}v${yL - yH}h${-span}Z`)
      if (selected) {
        // handles on the range edges, half way up the profile
        const ym = (yH + yL) / 2
        ;[a, b].forEach((p, i) => {
          out += `<circle cx="${p.x}" cy="${ym}" r="5" fill="var(--background)" stroke="${c}" stroke-width="2" data-id="${d.id}" data-part="${i}" style="pointer-events:all;cursor:ew-resize"/>`
        })
      }
      return `<g>${out}</g>`
    }
    case "long":
    case "short":
    case "tsl": {
      const { long, entry, stop, target, risk, reward } = riskLevels(d)
      const st = riskStatus(d, opts.bars)
      const lot = opts.lotSize
      const xs = a.x
      const xHit = st.at != null && st.state !== "open" ? m.toPx({ time: st.at, price: entry })?.x : null
      const xe = Math.max(xs + 60, xHit ?? w)
      const yE = a.y
      const yS = m.toPx({ time: d.points[0].time, price: stop })?.y ?? a.y
      const yT = m.toPx({ time: d.points[0].time, price: target })?.y ?? a.y
      const g = color("--profit"), r = color("--loss")
      const rr = risk ? (reward / risk).toFixed(2) : "—"
      const sg = (v: number) => `${v >= 0 ? "+" : ""}${fmt(v)}`
      let status = ""
      let sc = c
      if (st.state === "target") { status = `Target hit · ${sg(reward)} pts · ₹${fmt(reward * lot)}/lot`; sc = g }
      else if (st.state === "stop") { status = `Stop hit · ${sg(-risk)} pts · -₹${fmt(risk * lot)}/lot`; sc = r }
      else if (st.state === "open" && st.now != null) {
        const pnl = long ? st.now - entry : entry - st.now
        status = `Open · ${sg(pnl)} pts · ₹${fmt(pnl * lot)}/lot`
        sc = pnl >= 0 ? g : r
      } else status = "Waiting for entry"
      const fadeT = st.state === "stop" ? 0.07 : 0.16
      const fadeS = st.state === "target" ? 0.07 : 0.16
      out = `<rect x="${xs}" y="${Math.min(yE, yT)}" width="${xe - xs}" height="${Math.abs(yT - yE)}" fill="${g}" fill-opacity="${fadeT}"/>` +
        `<rect x="${xs}" y="${Math.min(yE, yS)}" width="${xe - xs}" height="${Math.abs(yS - yE)}" fill="${r}" fill-opacity="${fadeS}"/>` +
        line({ x: xs, y: yE }, { x: xe, y: yE }) +
        line({ x: xs, y: yT }, { x: xe, y: yT }, `stroke="${g}" stroke-dasharray="4 3"`) +
        line({ x: xs, y: yS }, { x: xe, y: yS }, `stroke="${r}" stroke-dasharray="4 3"`) +
        label(xs + 4, yT + (yT < yE ? 13 : -5), `Target ${fmt(target)} · ${sg(long ? reward : -reward)} pts · ₹${fmt(reward * lot)}/lot`, g) +
        label(xs + 4, yS + (yS > yE ? -5 : 13), `Stop ${fmt(stop)} · ${sg(long ? -risk : risk)} pts · ₹${fmt(risk * lot)}/lot`, r) +
        label(xs + 4, yE - 5, `${long ? "Long" : "Short"} ${fmt(entry)} · R:R ${rr} · ${status}`, sc) +
        hit(`M${xs},${Math.min(yT, yS)}h${xe - xs}v${Math.abs(yT - yS)}h${xs - xe}Z`)
      if (xHit != null && st.exit != null) {
        const yx = m.toPx({ time: st.at!, price: st.exit })?.y
        if (yx != null) out += `<circle cx="${xHit}" cy="${yx}" r="4" fill="${st.state === "target" ? g : r}"/>`
      }
      break
    }
    case "text":
      out = `<text x="${a.x}" y="${a.y}" fill="${c}" font-size="13" font-weight="500" font-family="Inter, system-ui" paint-order="stroke" stroke="var(--background)" stroke-width="3">${esc(d.text || "Note")}</text>` +
        `<rect x="${a.x - 2}" y="${a.y - 14}" width="${Math.max(30, (d.text || "Note").length * 7.5)}" height="18" fill="transparent" data-id="${d.id}" data-part="body" style="pointer-events:all;cursor:move"/>`
      break
  }
  if (selected && RISK_TOOLS.includes(d.type)) {
    // entry, stop and target handles, all at the entry's time
    const { stop, target } = riskLevels(d)
    const hs = [d.points[0], { time: d.points[0].time, price: stop }, { time: d.points[0].time, price: target }]
    hs.forEach((q, i) => {
      const p = m.toPx(q)
      if (p) out += `<circle cx="${p.x}" cy="${p.y}" r="5" fill="var(--background)" stroke="${c}" stroke-width="2" data-id="${d.id}" data-part="${i}" style="pointer-events:all;cursor:ns-resize"/>`
    })
  } else if (selected) {
    pts.forEach((p, i) => {
      out += `<circle cx="${p!.x}" cy="${p!.y}" r="5" fill="var(--background)" stroke="${c}" stroke-width="2" data-id="${d.id}" data-part="${i}" style="pointer-events:all;cursor:grab"/>`
    })
  }
  return `<g>${out}</g>`
}
