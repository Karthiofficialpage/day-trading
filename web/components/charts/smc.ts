/**
 * Market structure and order blocks, ported from Market Lab (market-lab/sx/structure.py and sx/smc.py).
 *
 *   Swing      a candle whose high is the highest of the `n` candles each side (2 by default); lows mirror it.
 *              It is only known `n` candles later, so it can only be broken from then on.
 *   BOS        a candle CLOSES above the last confirmed swing high (or below the last swing low) in the
 *              direction of the running trend: break of structure, the trend continues.
 *   CHoCH      the same break against the running trend: change of character, the trend flips.
 *              Each swing can be broken once.
 *   Order block for every break, the last opposite-colour candle in the 15 before the breaking candle
 *              (for an up break, the last red candle): where the big orders went in. Zone = its low..high.
 *              Tested once price comes back into it; broken on a close through it.
 */
import type { Bar } from "@/lib/api"

export type Swing = { time: number; kind: "H" | "L"; price: number; label: "H" | "L" | "HH" | "LH" | "HL" | "LL" }
export type Break = { time: number; type: "BOS" | "CHoCH"; bull: boolean; level: number; from: number }
export type OrderBlock = {
  bull: boolean; start: number; formed: number; top: number; bottom: number; type: "BOS" | "CHoCH"
  testedAt: number | null; brokenAt: number | null
}
export type Structure = { swings: Swing[]; breaks: Break[]; blocks: OrderBlock[]; trend: 1 | -1 | 0 }

const OB_LOOKBACK = 15

export function detectStructure(bars: Bar[], n = 2): Structure {
  const len = bars.length
  const swings: (Swing & { at: number })[] = []
  const last: Record<"H" | "L", number | null> = { H: null, L: null }
  for (let i = n; i < len - n; i++) {
    let isH = true, isL = true
    for (let k = i - n; k <= i + n; k++) {
      if (bars[k].high > bars[i].high) isH = false
      if (bars[k].low < bars[i].low) isL = false
    }
    for (const [kind, ok, p] of [["H", isH, bars[i].high], ["L", isL, bars[i].low]] as const) {
      if (!ok) continue
      const prev = last[kind]
      const label = prev == null ? kind : kind === "H" ? (p > prev ? "HH" : "LH") : (p > prev ? "HL" : "LL")
      last[kind] = p
      swings.push({ time: bars[i].time, kind, price: p, label, at: i + n })   // `at`: the bar that confirms it
    }
  }
  swings.sort((a, b) => a.at - b.at)

  // walk the closes: breaks of the last confirmed swing high / low
  const breaks: (Break & { k: number })[] = []
  let trend: 1 | -1 | 0 = 0
  let hi: (typeof swings)[number] | null = null, lo: (typeof swings)[number] | null = null
  let usedHi: number | null = null, usedLo: number | null = null
  let j = 0
  for (let i = 0; i < len; i++) {
    while (j < swings.length && swings[j].at <= i) {
      if (swings[j].kind === "H") hi = swings[j]
      else lo = swings[j]
      j++
    }
    const c = bars[i].close
    if (hi && c > hi.price && usedHi !== hi.time) {
      breaks.push({ time: bars[i].time, type: trend < 0 ? "CHoCH" : "BOS", bull: true, level: hi.price, from: hi.time, k: i })
      trend = 1
      usedHi = hi.time
    } else if (lo && c < lo.price && usedLo !== lo.time) {
      breaks.push({ time: bars[i].time, type: trend > 0 ? "CHoCH" : "BOS", bull: false, level: lo.price, from: lo.time, k: i })
      trend = -1
      usedLo = lo.time
    }
  }

  // order blocks: the last opposite-colour candle before each break
  const blocks: OrderBlock[] = []
  for (const e of breaks) {
    let src = -1
    for (let m = e.k - 1; m > Math.max(e.k - OB_LOOKBACK, 0); m--) {
      const b = bars[m]
      if (e.bull ? b.close < b.open : b.close > b.open) {
        src = m
        break
      }
    }
    if (src < 0) continue
    const ob: OrderBlock = {
      bull: e.bull, start: bars[src].time, formed: e.time, top: bars[src].high, bottom: bars[src].low, type: e.type,
      testedAt: null, brokenAt: null,
    }
    for (let m = e.k + 1; m < len; m++) {
      const b = bars[m]
      if (ob.testedAt == null && (e.bull ? b.low <= ob.top : b.high >= ob.bottom)) ob.testedAt = b.time
      if (e.bull ? b.close < ob.bottom : b.close > ob.top) {
        ob.brokenAt = b.time
        break
      }
    }
    blocks.push(ob)
  }
  return {
    swings: swings.map(({ at: _at, ...s }) => s),
    breaks: breaks.map(({ k: _k, ...b }) => b),
    blocks,
    trend,
  }
}

export type SmcOpts = {
  bos: boolean; choch: boolean; swings: boolean; blocks: boolean; hideBroken: boolean
  bull: string; bear: string; choch_: string; muted: string; bg: string
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
const text = (x: number, y: number, t: string, fill: string, bg: string, anchor = "middle", size = 9.5, weight = 600) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" font-family="Inter, system-ui" text-anchor="${anchor}" fill="${fill}" paint-order="stroke" stroke="${bg}" stroke-width="3">${esc(t)}</text>`

export function renderStructure(
  s: Structure,
  toX: (time: number) => number | null,
  toY: (price: number) => number | null,
  w: number,
  o: SmcOpts,
  since = -Infinity,   // only draw what happened from this time on (the current day)
) {
  let out = ""
  if (o.blocks) {
    for (const b of s.blocks) {
      if (b.formed < since || (o.hideBroken && b.brokenAt != null)) continue
      const x0 = toX(b.start)
      if (x0 == null || x0 > w) continue
      const x1 = b.brokenAt != null ? toX(b.brokenAt) ?? w : w
      if (x1 < 0) continue
      const yt = toY(b.top), yb = toY(b.bottom)
      if (yt == null || yb == null) continue
      const col = b.bull ? o.bull : o.bear
      const broken = b.brokenAt != null
      const y = Math.min(yt, yb), h = Math.max(2, Math.abs(yb - yt)), wd = Math.max(2, x1 - x0)
      out += `<rect x="${x0}" y="${y}" width="${wd}" height="${h}" fill="${col}" fill-opacity="${broken ? 0.05 : 0.14}" stroke="${col}" stroke-opacity="${broken ? 0.35 : 0.8}" stroke-width="1"${broken ? ' stroke-dasharray="3 3"' : ""}/>`
      if (wd >= 40) {
        const state = broken ? "broken" : b.testedAt != null ? "tested" : "fresh"
        out += text(x0 + 3, b.bull ? y + h + 10 : y - 3, `OB ${b.bull ? "▲" : "▼"} · ${state}`, col, o.bg, "start", 9, 600)
      }
    }
  }
  for (const e of s.breaks) {
    if (e.time < since) continue
    if (e.type === "BOS" ? !o.bos : !o.choch) continue
    const xa = toX(e.from), xb = toX(e.time), y = toY(e.level)
    if (xb == null || y == null) continue
    const x1 = Math.max(xa ?? 0, 0)
    const col = e.type === "CHoCH" ? o.choch_ : e.bull ? o.bull : o.bear
    out += `<line x1="${x1}" x2="${xb}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="${e.type === "CHoCH" ? 1.5 : 1.25}"${e.type === "CHoCH" ? ' stroke-dasharray="5 3"' : ""}/>`
    out += text((x1 + xb) / 2, e.bull ? y - 4 : y + 12, `${e.type} ${e.bull ? "↑" : "↓"}`, col, o.bg)
  }
  if (o.swings) {
    for (const sw of s.swings) {
      if (sw.time < since || sw.label.length < 2) continue
      const x = toX(sw.time), y = toY(sw.price)
      if (x == null || y == null || x < 0 || x > w) continue
      const up = sw.label === "HH" || sw.label === "HL"
      out += text(x, sw.kind === "H" ? y - 6 : y + 13, sw.label, up ? o.bull : o.bear, o.bg, "middle", 8.5, 500)
    }
  }
  return out
}
