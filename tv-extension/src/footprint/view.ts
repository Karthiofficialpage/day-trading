/** The footprint as HTML (panel and popup) and as SVG over the chart. */
import type { LayerCtx } from "@/components/charts/opening-lines"

import { verdict, type FpCandle, type Reading, type Zone } from "./model"

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const fmtVol = (v: number) => {
  const a = Math.abs(v), sign = v < 0 ? "−" : ""
  const cut = (x: number, u: string) => sign + (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + u
  return a >= 1e6 ? cut(a / 1e6, "M") : a >= 1e3 ? cut(a / 1e3, "K") : sign + String(+a.toFixed(2))
}
const px = (v: number) => v.toFixed(2)
const trim = (v: number) => String(+v.toFixed(2))
const signed = (v: number) => `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${fmtVol(v)}</span>`
const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16)

const TITLES = { buy: "Buying imbalance", sell: "Selling imbalance", both: "Imbalances on both sides", none: "No stacked imbalance" }
const WAITING: Record<Exclude<Reading["state"], "ok">, string> = {
  off: "Footprint imbalances are switched off in the extension.",
  "need-footprint": "Set this chart's type to Volume footprint. It needs a TradingView plan that includes it.",
  loading: "Waiting for TradingView's footprint for this day…",
  intraday: "Use an intraday timeframe, such as 1 or 5 minutes.",
}

export function readingHtml(r: Reading | null, maxRows = 24): string {
  if (!r) return `<p class="fp-note">Open a TradingView chart.</p>`
  if (r.state !== "ok" || !r.candle) return `<p class="fp-note">${WAITING[r.state === "ok" ? "loading" : r.state]}</p>`
  const c = r.candle
  const v = verdict(c)
  const singles = (k: "buyImb" | "sellImb") => c.rows.filter((x) => x[k]).length
  return `<div class="fp-top"><b class="${v === "buy" ? "up" : v === "sell" ? "down" : ""}">${TITLES[v]}</b>
      <span class="fp-muted">${hhmm(c.time)} · ${c.live ? "forming" : "closed"}</span></div>
    <div class="fp-muted">${singles("buyImb")} buy and ${singles("sellImb")} sell rows past ${r.rules.ratioPct}%; ${Math.max(2, r.rules.stacked)} in a row make a zone</div>
    <div class="fp-stats"><span>Delta ${signed(c.delta)}</span><span>Volume ${fmtVol(c.buy + c.sell)}</span>${c.cvd == null ? "" : `<span>CVD ${signed(c.cvd)}</span>`}</div>
    ${ladder(c, maxRows)}
    ${r.zones.length ? `<div class="fp-zones">${r.zones.slice(0, 4).map((z) =>
      `<div><span class="${z.bull ? "up" : "down"}">${z.bull ? "Buy" : "Sell"} zone ×${z.rows}</span><span>${trim(z.bottom)} – ${trim(z.top)}</span><span class="fp-muted">${hhmm(z.time)}</span></div>`).join("")}</div>` : ""}
    <div class="fp-muted">${r.method && r.method !== "bars" ? "Buy and sell from tick data" : "Buy and sell estimated from smaller candles"} · ${esc(r.symbol)} · ${esc(r.res)}</div>`
}

/** Sells left, price middle, buys right, high to low. A tall candle is cut to the rows around its close. */
function ladder(c: FpCandle, maxRows: number) {
  let rows = c.rows
  if (rows.length > maxRows) {
    const at = rows.findIndex((x) => c.close < x.price + c.rowSize)
    const from = Math.max(0, Math.min(rows.length - maxRows, (at < 0 ? rows.length : at) - Math.floor(maxRows / 2)))
    rows = rows.slice(from, from + maxRows)
  }
  const cut = c.rows.length - rows.length
  const isPoc = (p: number) => c.poc != null && c.poc >= p - 1e-6 && c.poc < p + c.rowSize - 1e-6
  return `<table class="fp"><thead><tr><th>Sell</th><th>Price</th><th>Buy</th></tr></thead><tbody>${[...rows].reverse().map((x) =>
    `<tr class="${isPoc(x.price) ? "poc" : ""}"><td class="${x.sellImb ? "s" : ""}">${fmtVol(x.sell)}</td><td>${px(x.price)}</td><td class="${x.buyImb ? "b" : ""}">${fmtVol(x.buy)}</td></tr>`).join("")}</tbody></table>
    ${cut ? `<div class="fp-muted">${cut} more rows further from the close</div>` : ""}`
}

/** Shared styles; the host sets --bg, --fg, --muted, --border, --up and --down. */
export const FP_CSS = `
  .up { color: var(--up); } .down { color: var(--down); }
  .fp-muted, .fp-note { color: var(--muted); font-size: 11.5px; } .fp-note { margin: 0; }
  .fp-top, .fp-stats, .fp-zones > div { display: flex; justify-content: space-between; gap: 10px; }
  .fp-zones { display: grid; gap: 2px; white-space: nowrap; font-size: 12px; font-variant-numeric: tabular-nums; }
  table.fp { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .fp th { font-weight: 500; color: var(--muted); padding: 2px 6px; }
  .fp td { padding: 1px 6px; border-top: 1px solid var(--border); }
  .fp tr > :nth-child(1) { text-align: right; width: 34%; } .fp tr > :nth-child(2) { text-align: center; } .fp tr > :nth-child(3) { text-align: left; width: 34%; }
  .fp td.b { color: var(--up); font-weight: 700; background: color-mix(in oklab, var(--up) 16%, transparent); }
  .fp td.s { color: var(--down); font-weight: 700; background: color-mix(in oklab, var(--down) 16%, transparent); }
  .fp tr.poc td:nth-child(2) { background: var(--fg); color: var(--bg); font-weight: 600; }
`

export function renderFootprint(ctx: LayerCtx, candles: FpCandle[], zones: Zone[], spacing: number, o: { zones: boolean; hideBroken: boolean; rows: boolean }) {
  const { toX, toY, w, col } = ctx
  let out = ""
  if (o.zones) {
    for (const z of zones) {
      if (z.brokenAt != null && o.hideBroken) continue
      const x = toX(z.time), y1 = toY(z.top), y2 = toY(z.bottom)
      const x2 = z.brokenAt != null ? toX(z.brokenAt) : w
      if (x == null || y1 == null || y2 == null || x2 == null || x2 < 0 || x > w) continue
      const c = col(z.bull ? "--profit" : "--loss")
      out += `<rect x="${x}" y="${y1}" width="${Math.max(1, x2 - x)}" height="${Math.max(1, y2 - y1)}" fill="${c}" fill-opacity="${z.brokenAt != null ? 0.05 : 0.13}" stroke="${c}" stroke-opacity="0.6"${z.live ? ' stroke-dasharray="4 3"' : ""}/>`
      const near = w - x < 150   // a zone from the newest candle: write its label back over the chart, not off the edge
      out += `<text x="${near ? w - 4 : Math.max(4, x + spacing / 2 + 4)}" text-anchor="${near ? "end" : "start"}" y="${y1 - 3}" font-size="10" font-family="Inter, system-ui" fill="${c}" paint-order="stroke" stroke="${col("--background")}" stroke-width="3">${z.bull ? "Buy" : "Sell"} imbalance ×${z.rows}${z.live ? " (forming)" : ""}</text>`
    }
  }
  if (o.rows && spacing >= 4) {
    for (const c of candles) {
      const x = toX(c.time)
      if (x == null || x < -spacing || x > w + spacing) continue
      for (const r of c.rows) {
        if (!r.buyImb && !r.sellImb) continue
        const a = toY(r.price + c.rowSize), b = toY(r.price)
        if (a == null || b == null) continue
        const bar = (at: number, v: string) => `<rect x="${at - 1}" y="${a}" width="2" height="${Math.max(1.5, b - a - 0.5)}" fill="${col(v)}"/>`
        if (r.buyImb) out += bar(x + spacing * 0.44, "--profit")
        if (r.sellImb) out += bar(x - spacing * 0.44, "--loss")
      }
    }
  }
  return out
}
