/** Trade lines over the chart: entry, stop and target of open trades, and entry-to-exit of closed ones. */
import type { LayerCtx } from "@/components/charts/opening-lines"

import { RETEST } from "./auto.ts"
import { bothPts, chartDir, chartNameOf, fmtInr, isModelled, mtm, pricePoints, round2, signed, signedPts, type PaperState } from "./model.ts"

/** Times are exchange time (YYYY-MM-DD HH:MM:SS), prices are chart prices, `pts` is in the contract's price. */
export type TradeLine = {
  id: string; symbol: string; label: string; dir: 1 | -1; auto: boolean
  entry: number; entryAt: string; pts: number
  sl: number | null; target: number | null
  rate: number                                      // contract points per chart point (an option's delta)
  exit: number | null; exitAt: string | null; reason: string
  retest: boolean   // entered on a return to a zone, not on a new one
  sim?: number      // number in the Day results list: not a paper trade, nothing to drag or click
  now?: number      // still open: the chart price at the last candle
  modelled: boolean // an option priced from the chart, so its points differ from the chart's
}

export function tradeLines(st: PaperState): TradeLine[] {
  if (!st.prefs.lines) return []
  return [
    ...st.trades.slice(-300).map((t): TradeLine => ({
      id: t.id, symbol: t.symbol, label: t.label, dir: t.direction === "LONG" ? 1 : -1, auto: !!t.auto, entry: t.entryUnder, entryAt: t.entryAt,
      pts: pricePoints(t.gross, t.qty), sl: t.sl ?? null, target: t.target ?? null, rate: 1, exit: t.exitUnder, exitAt: t.exitAt, reason: t.reason, retest: t.setup === RETEST, modelled: isModelled(t),
    })),
    ...st.positions.map((p): TradeLine => ({
      id: p.id, symbol: p.contract.kind === "model" ? p.contract.underlying : p.contract.symbol, label: p.label, dir: chartDir(p) > 0 ? 1 : -1,
      auto: !!p.auto, entry: p.entryUnder, entryAt: p.openedAt, pts: pricePoints(mtm(p), p.qty), sl: p.sl, target: p.target,
      rate: p.contract.kind === "model" ? p.contract.delta : 1, exit: null, exitAt: null, reason: "", retest: p.setup === RETEST, now: p.lastUnder, modelled: p.contract.kind === "model",
    })),
  ]
}

export const chartTime = (at: string) => Date.parse(`${at.replace(" ", "T")}Z`) / 1000
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function renderTradeLines(ctx: LayerCtx, lines: TradeLine[]) {
  const { bars, toX, toY, w, h, col } = ctx
  const bg = col("--background")
  /** The centre of the candle a time falls in. */
  const xAt = (at: string) => {
    const t = chartTime(at)
    let lo = 0, hi = bars.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (bars[mid].time <= t) lo = mid
      else hi = mid - 1
    }
    return toX(bars[lo].time)
  }
  const text = (x: number, y: number, t: string, fill: string, anchor = "start") =>
    `<text x="${x}" y="${y}" font-size="11" font-weight="600" font-family="Inter, system-ui" text-anchor="${anchor}" fill="${fill}" paint-order="stroke" stroke="${bg}" stroke-width="3">${esc(t)}</text>`
  const arrow = (x: number, y: number, up: boolean, fill: string) => {
    const s = up ? 1 : -1
    return `<path d="M${x} ${y + 3 * s}l-5 ${9 * s}h10z" fill="${fill}" stroke="${bg}"/>`
  }
  /** A solid label centred on x, kept on the chart. */
  const tag = (x: number, y: number, t: string, fill: string) => {
    if (x < 0 || x > w || y < -30 || y > h + 30) return ""      // its candle is off screen
    const tw = 12 + t.length * 6.2
    const cx = Math.max(tw / 2 + 2, Math.min(w - tw / 2 - 2, x)), cy = Math.max(10, Math.min(h - 10, y))
    return `<rect x="${cx - tw / 2}" y="${cy - 9}" width="${tw}" height="18" rx="5" fill="${fill}"/><text x="${cx}" y="${cy + 4}" font-size="11" font-weight="600" font-family="Inter, system-ui" text-anchor="middle" fill="${bg}">${esc(t)}</text>`
  }
  // room for full labels? otherwise just the number at the entry and the points at the exit
  const sims = lines.filter((l) => l.sim)
  const xs = sims.flatMap((l) => [xAt(l.entryAt), l.exitAt ? xAt(l.exitAt) : null]).filter((v): v is number => v != null)
  const compact = sims.length > 1 && (Math.max(...xs) - Math.min(...xs)) / sims.length < 190
  let out = "", tags = ""      // tags go on top of every line
  for (const l of lines) {
    const x = xAt(l.entryAt), y = toY(l.entry)
    if (x == null || y == null) continue
    const move = round2(l.dir * ((l.exit ?? l.now ?? l.entry) - l.entry))      // the chart's full move, + in the trade's favour
    const moved = bothPts(l.label, move, l.pts, l.modelled)
    const side = col(l.dir > 0 ? "--buy" : "--sell")
    const result = col(l.pts > 0 ? "--profit" : l.pts < 0 ? "--loss" : "--muted-foreground")
    if (l.sim) {
      const end = l.exitAt ? xAt(l.exitAt) : toX(bars[bars.length - 1].time), y2 = toY(l.exit ?? l.now ?? l.entry)
      if (end == null || y2 == null) continue
      const x2 = Math.max(end, x + 14)      // in and out on one candle still shows
      const long = l.dir > 0
      // the box from entry to exit, in the colour of the result
      out += `<rect x="${x}" y="${Math.min(y, y2)}" width="${x2 - x}" height="${Math.max(2, Math.abs(y2 - y))}" fill="${result}" fill-opacity="0.16"/>`
      for (const [p, c] of [[l.target, "--profit"], [l.sl, "--loss"]] as const) {
        const yy = p == null ? null : toY(p)
        if (yy != null) out += `<line x1="${x}" y1="${yy}" x2="${x2}" y2="${yy}" stroke="${col(c)}" stroke-width="1.5" stroke-dasharray="2 3"/>`
      }
      out += `<line x1="${x}" y1="${y}" x2="${x2}" y2="${y}" stroke="${side}" stroke-width="1.5"/>`
      out += `<line x1="${x2}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${result}" stroke-width="1.5"/>`
      out += `<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${result}" stroke-width="2.5"${l.exit == null ? ' stroke-dasharray="6 4"' : ""}/>`
      out += arrow(x, y, long, side)
      out += `<circle cx="${x2}" cy="${y2}" r="4.5" fill="${bg}" stroke="${result}" stroke-width="2.5"/>`
      const right = l.label.split(" ").pop()
      tags += tag(x, y + (long ? 24 : -24), compact ? `${l.sim}${l.retest ? "R" : ""}` : `#${l.sim} ${l.retest ? "Retest · " : ""}${right === "CE" || right === "PE" ? `Buy ${right}` : long ? "Buy" : "Sell"} ${l.entryAt.slice(11, 16)}`, side)
      tags += tag(x2, y2 + (y2 <= y ? -18 : 18), l.exit == null ? compact ? `open ${signed(move)}` : `#${l.sim} open · ${moved}`
        : compact ? signed(move) : `#${l.sim} Exit ${l.exitAt!.slice(11, 16)} · ${moved}`, result)
      continue
    }
    if (l.exit != null && l.exitAt) {
      const x2 = xAt(l.exitAt), y2 = toY(l.exit)
      if (x2 == null || y2 == null) continue
      out += `<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${result}" stroke-width="1.5" stroke-dasharray="5 3"/>`
      out += arrow(x, y, l.dir > 0, side)
      out += `<circle cx="${x2}" cy="${y2}" r="4" fill="${result}" stroke="${bg}" stroke-width="1.5"/>`
      out += text(x2 + 8, y2 + 4, `${moved} · ${l.reason}`, result)
      continue
    }
    // open: lines run to the right edge; the tags on the right are what you drag (stop, target) or click (exit)
    const right = w - 8
    const row = (yy: number, price: number, t: string, colour: string, level: "sl" | "target" | "exit") => {
      const cy = Math.max(10, Math.min(h - 10, yy))      // off screen: the tag waits at the edge
      const width = 14 + t.length * 6.3
      return `<line x1="${x}" y1="${yy}" x2="${w}" y2="${yy}" stroke="${colour}" stroke-width="1.5"${level === "exit" ? "" : ' stroke-dasharray="6 4"'}/>
        <g data-id="${esc(l.id)}" data-level="${level}" style="pointer-events:all;cursor:${level === "exit" ? "pointer" : "ns-resize"}">
        <title>${level === "exit" ? "Exit this paper trade now" : `Drag to move the ${level === "sl" ? "stop" : "target"} (${price.toFixed(2)})`}</title>
        <rect x="${right - width}" y="${cy - 9}" width="${width}" height="18" rx="5" fill="${colour}"/>
        <text x="${right - width / 2}" y="${cy + 4}" font-size="11" font-weight="600" font-family="Inter, system-ui" text-anchor="middle" fill="${bg}">${esc(t)}</text></g>`
    }
    const away = (p: number) => bothPts(l.label, l.dir * (p - l.entry), l.dir * (p - l.entry) * l.rate, l.modelled)
    if (l.target != null) { const yy = toY(l.target); if (yy != null) out += row(yy, l.target, `↕ Target ${l.target.toFixed(2)} · ${away(l.target)}`, col("--profit"), "target") }
    if (l.sl != null) { const yy = toY(l.sl); if (yy != null) out += row(yy, l.sl, `↕ Stop ${l.sl.toFixed(2)} · ${away(l.sl)}`, col("--loss"), "sl") }
    out += row(y, l.entry, `${l.auto ? "Auto " : ""}${l.label} · ${moved} · Exit ✕`, side, "exit")
    out += arrow(x, y, l.dir > 0, side)
  }
  return out + tags
}

/** The day's totals, along the bottom of the chart, clear of TradingView's legend. */
export function renderDayTotals(w: number, h: number, col: (v: string) => string, t: { date: string; trades: number; orders: number; wins: number; closed: number; moved: number | null; name: string; points: number; net: number }) {
  const c = col(t.net > 0 ? "--profit" : t.net < 0 ? "--loss" : "--muted-foreground")
  const s = `Day results ${t.date} · ${t.trades} trade${t.trades === 1 ? "" : "s"}, ${t.orders} orders · won ${t.wins} of ${t.closed} · ${t.moved == null ? signedPts(t.points) : `${t.name} ${signed(t.moved)}, option ${signed(t.points)} pts`} · ${t.net < 0 ? "−" : "+"}₹${fmtInr(Math.abs(t.net), 0)}`
  const tw = 20 + s.length * 6.6
  return `<rect x="${(w - tw) / 2}" y="${h - 32}" width="${tw}" height="24" rx="7" fill="${col("--background")}" fill-opacity="0.92" stroke="${c}" stroke-width="1.5"/><text x="${w / 2}" y="${h - 16}" font-size="12" font-weight="600" font-family="Inter, system-ui" text-anchor="middle" fill="${c}">${esc(s)}</text>`
}
