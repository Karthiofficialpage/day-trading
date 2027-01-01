/**
 * NSE Lab studies on TradingView. Runs in the page itself (MAIN world), next to TradingView's own code.
 *
 * It reads the bars TradingView has loaded for each chart (live, or whatever history you scrolled or
 * jumped to, bar replay included) and draws our chart studies over the price pane with the very same
 * code the Strategy Lab chart uses (web/components/charts/*). Positions come from TradingView's own
 * time and price scales, so the overlay follows every scroll, zoom and resize. Nothing is added to the
 * layout: no drawings, no indicators, nothing saved.
 *
 * Settings come from the extension's popup through bridge.js (window.postMessage).
 */
import { renderFvgs, detectFvgs, type Fvg } from "@/components/charts/fvg"
import { realMoves, renderOpeningLines, type LayerCtx } from "@/components/charts/opening-lines"
import { detectStructure, renderStructure, type Structure } from "@/components/charts/smc"
import { buildProfiles, renderProfiles, type TpoProfile } from "@/components/charts/tpo"
import { renderValueArea, type ValueProfile } from "@/components/charts/value-area"
import type { Bar } from "@/lib/api"
import type { OpeningSetup, ToolboxSettings } from "@/lib/toolbox"

import { findAbsorption, renderAbsorption, renderAbsorptionTags, TAG_ROW } from "./footprint/absorption"
import { findBubbles, renderBubbles, type Flow } from "./footprint/bubbles"
import { DELTA_ROW, renderDeltaRow } from "./footprint/delta"
import { buildRows, findStacks, findZones, RULES, verdict, type FpCandle, type Level, type Reading, type Rules, type Zone } from "./footprint/model"
import { renderFootprint } from "./footprint/view"
import { dayOpenSetup } from "./opening"
import { standingZones, type Signal, type Standing } from "./paper/auto"
import { DAY_DEFAULTS, simulateDay, type DayCandle, type DayMessage, type DayPrefs, type Model } from "./paper/day"
import { chartTime, renderDayTotals, renderTradeLines, type TradeLine } from "./paper/lines"
import { chartNameOf, type Quote } from "./paper/model"
import { DEFAULTS, type Settings } from "./settings"

const DAY = 86400
const OPEN = 555 * 60 // 09:15

// ---------- colours: the Strategy Lab's own (web/app/globals.css), light and dark ----------
const LIGHT: Record<string, string> = {
  "--profit": "oklch(0.6 0.15 155)", "--loss": "oklch(0.6 0.21 25)", "--choch": "oklch(0.6 0.19 45)",
  "--value": "oklch(0.58 0.17 295)", "--level": "oklch(0.76 0.17 88)", "--band": "oklch(0.62 0.04 250)",
  "--band-line": "oklch(0.42 0.15 262)", "--buy": "oklch(0.55 0.19 260)", "--sell": "oklch(0.64 0.2 40)",
  "--chart-3": "oklch(0.444 0.011 73.639)", "--muted-foreground": "oklch(0.553 0.013 58.071)", "--background": "oklch(1 0 0)", "--foreground": "oklch(0.147 0.004 49.25)",
}
const DARK: Record<string, string> = {
  "--profit": "oklch(0.72 0.16 155)", "--loss": "oklch(0.68 0.19 25)", "--choch": "oklch(0.72 0.17 50)",
  "--value": "oklch(0.72 0.14 295)", "--level": "oklch(0.87 0.17 95)", "--band": "oklch(0.68 0.04 250)",
  "--band-line": "oklch(0.6 0.16 262)", "--buy": "oklch(0.62 0.18 260)", "--sell": "oklch(0.68 0.18 45)",
  "--chart-3": "oklch(0.444 0.011 73.639)", "--muted-foreground": "oklch(0.709 0.01 56.259)", "--background": "oklch(0.147 0.004 49.25)", "--foreground": "oklch(0.985 0.001 106.423)",
}
const palette = () => (document.documentElement.classList.contains("theme-dark") ? DARK : LIGHT)

// ---------- time zones: our studies work in "chart time" (exchange wall-clock time stored as UTC) ----------
const tzCache = new Map<string, number>()
function tzOffset(tz: string, t: number) {
  const key = `${tz}|${Math.floor(t / 3600)}`
  let off = tzCache.get(key)
  if (off == null) {
    const p = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(t * 1000))
    const v = (k: string) => Number(p.find((x) => x.type === k)?.value)
    off = Date.UTC(v("year"), v("month") - 1, v("day"), v("hour"), v("minute"), v("second")) / 1000 - t
    tzCache.set(key, off)
  }
  return off
}

// ---------- value area: the engine's profile() (engine/nselab/value_area.py), time at price ----------
function profile(bars: Bar[], bucket: number, pct: number) {
  if (!bars.length) return null
  const rows = new Map<number, number>()
  for (const b of bars) for (let k = Math.floor(b.low / bucket); k <= Math.floor(b.high / bucket); k++) rows.set(k, (rows.get(k) ?? 0) + 1)
  const keys = [...rows.keys()].sort((a, b) => a - b)
  const counts = keys.map((k) => rows.get(k)!)
  const mid = (keys[0] + keys[keys.length - 1]) / 2
  let poc = 0
  for (let i = 1; i < keys.length; i++) {
    if (counts[i] > counts[poc] || (counts[i] === counts[poc] && Math.abs(keys[i] - mid) < Math.abs(keys[poc] - mid))) poc = i
  }
  const total = counts.reduce((a, b) => a + b, 0)
  let lo = poc, hi = poc, inside = counts[poc]
  while (inside < (total * pct) / 100 && (lo > 0 || hi < keys.length - 1)) {
    const up = hi < keys.length - 1 ? counts[hi + 1] : -1
    const dn = lo > 0 ? counts[lo - 1] : -1
    if (up >= dn) inside += counts[++hi]
    else inside += counts[--lo]
  }
  return {
    poc: (keys[poc] + 0.5) * bucket, vah: (keys[hi] + 1) * bucket, val: keys[lo] * bucket, bucket,
    rows: keys.map((k, i) => ({ price: k * bucket, count: counts[i] })), minutes: bars.length,
  }
}

const iso = (day: number) => new Date(day * DAY * 1000).toISOString().slice(0, 10)

function byDay(bars: Bar[]) {
  const m = new Map<number, Bar[]>()
  for (const b of bars) {
    const d = Math.floor(b.time / DAY)
    if (!m.has(d)) m.set(d, [])
    m.get(d)!.push(b)
  }
  return m
}

function valueProfiles(days: Map<number, Bar[]>, s: Settings): ValueProfile[] {
  const out: ValueProfile[] = []
  let prev: [number, Bar[]] | null = null
  for (const [d, bs] of days) {
    const src = s.vaMode === "prev_day" ? prev : [d, bs] as [number, Bar[]]
    const p = src ? profile(src[1], Math.max(0.05, s.vaBucket), s.vaPct) : null
    if (p) {
      out.push({ ...p, date: iso(d), source: iso(src![0]), mode: s.vaMode, start_chart: d * DAY + OPEN, end_chart: d * DAY + 929 * 60 })
    }
    prev = [d, bs]
  }
  return out
}

// ---------- opening lines: the engine's day_setup() (engine/nselab/opening_lines.py) ----------
const colour = (o: number, c: number) => (c > o ? "green" : c < o ? "red" : "doji") as "green" | "red" | "doji"
const candle = (b: Bar) => ({ open: b.open, high: b.high, low: b.low, close: b.close, colour: colour(b.open, b.close) })

/** Needs the 09:15 and 09:16 one-minute candles, so it is read from a 1-minute chart and remembered. */
function openingSetups(symbol: string, days: Map<number, Bar[]>, oneMinute: boolean): OpeningSetup[] {
  const key = `nselab-ext:opening:${symbol}`
  let cache: Record<string, OpeningSetup> = {}
  try { cache = JSON.parse(localStorage.getItem(key) || "{}") } catch {}
  let changed = false
  const out: OpeningSetup[] = []
  for (const [d, bs] of days) {
    const date = iso(d)
    if (oneMinute) {
      const c1 = bs.find((b) => b.time % DAY === OPEN)
      const c2 = bs.find((b) => b.time % DAY === OPEN + 60)
      if (c1 && c2) {
        const a = candle(c1), b = candle(c2)
        const doji = a.colour === "doji" || b.colour === "doji"
        const s: OpeningSetup = {
          date, first: a, second: b, combo: `${a.colour}_${b.colour}`, doji,
          start: doji ? null : b.colour === "green" ? a.low : a.high,
          source: doji ? null : b.colour === "green" ? "low" : "high",
        }
        if (JSON.stringify(cache[date]) !== JSON.stringify(s)) {
          cache[date] = s
          changed = true
        }
      }
    }
    if (cache[date]) out.push(cache[date])
  }
  if (changed) {
    const keep = Object.keys(cache).sort().slice(-400)   // a year and a half of days is plenty
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(keep.map((k) => [k, cache[k]])))) } catch {}
  }
  return out
}

// ---------- TradingView's internals (not a public API: every access is guarded) ----------
/* eslint-disable @typescript-eslint/no-explicit-any */
type Tv = any

function charts(): Tv[] {
  const api = (window as any).TradingViewApi
  if (!api) return []
  try {
    const n = typeof api.chartsCount === "function" ? api.chartsCount() : 1
    const out: Tv[] = []
    for (let i = 0; i < n; i++) out.push(api.chart(i))
    return out
  } catch {
    try { return [api.activeChart()] } catch { return [] }
  }
}

type Data = {
  key: string
  symbol: string
  res: string
  tz: string
  day: number          // the active day (chart epoch day): the last day on screen
  bars: Bar[]          // the active day and the trading day before it, chart time
  idx: number[]        // TradingView bar index of each bar
  times: number[]      // chart time of each bar (for toX)
  interval: number
  dayStart: number     // TradingView bar index of the active day's first bar
  nextStart: number | null   // ... and of the next day's first bar, if loaded
  structure: Structure | null
  fvgs: Fvg[]
  tpo: TpoProfile[]
  va: ValueProfile[]
  setups: OpeningSetup[]
  needOneMinute: boolean
}

type ChartState = { day: { key: string; msg: DayMessage } | null; trades: SVGSVGElement; tradeSig: string; svg: SVGSVGElement; host: HTMLElement | null; data: Data | null; sig: string; clip: string; fp: Footprint | null }
let clipIds = 0
const states = new WeakMap<object, ChartState>()
const SVGNS = "http://www.w3.org/2000/svg"

let settings: Settings = { ...DEFAULTS }
const moreAsked = new WeakMap<object, number>()
let settingsVersion = 0

/**
 * Only the active day is worked out and drawn: the day of the last bar on screen (the live day while you
 * trade, or whichever old day you scroll or jump to). Its studies are built from that day and the trading
 * day before it (yesterday's value area, swings carried over from yesterday), so nothing else is read.
 */
function readData(c: Tv, prev: Data | null): Data | null {
  const model = c.chartModel()
  const ms = model.mainSeries()
  const ts = model.timeScale()
  const bs = ms.bars()
  if (!bs || bs.isEmpty?.() || bs.size() < 3) return null
  const first: number = bs.firstIndex(), last: number = bs.lastIndex()
  let tz = "Etc/UTC"
  try { tz = ms.symbolInfo()?.timezone || c.getTimezone?.() || tz } catch {}
  const timeAt = (i: number): number | null => {
    for (let j = i; j <= last; j++) {
      const v = bs.valueAt(j)
      if (v) return v[0]
    }
    return null
  }
  // first bar at or after UTC time t
  const lowerBound = (t: number) => {
    let lo = first, hi = last + 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const tm = timeAt(mid)
      if (tm != null && tm < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const chartDay = (t: number) => Math.floor((t + tzOffset(tz, t)) / DAY)
  const dayStartUtc = (d: number) => d * DAY - tzOffset(tz, d * DAY)

  // the last bar on screen (the newest bar when the right edge is empty space)
  let right = last
  try {
    const ri = Math.floor(ts.coordinateToIndex(ts.width() - 1))
    if (Number.isFinite(ri)) right = Math.max(first, Math.min(last, ri))
  } catch {}
  const rt = timeAt(right) ?? timeAt(first)
  if (rt == null) return null
  const day = chartDay(rt)
  const dayStart = lowerBound(dayStartUtc(day))
  const nextStart = lowerBound(dayStartUtc(day + 1))
  const prevT = dayStart > first ? timeAt(dayStart - 1) : null
  const from = prevT != null ? lowerBound(dayStartUtc(chartDay(prevT))) : dayStart
  const to = nextStart - 1
  // the active day's open or the day before isn't loaded yet (TradingView loads ~300 bars at first):
  // ask for more history, as scrolling left would. Each answer moves `first` back, so this stops by itself.
  if (from === first) {
    const now = Date.now()
    if (now - (moreAsked.get(c) ?? 0) > 2000) {
      moreAsked.set(c, now)
      try { if (ms.requestMoreDataAvailable?.() !== false) ms.requestMoreData(Math.ceil((2 * DAY) / 60)) } catch {}
    }
  }
  const lv = bs.valueAt(to), fv = bs.valueAt(from)
  if (!lv || !fv) return null
  const symbol = String(c.symbol())
  const res = String(c.resolution())
  const key = `${symbol}|${res}|${day}|${from}|${to}|${fv[0]}|${lv[0]}|${lv[1]}|${lv[2]}|${lv[3]}|${lv[4]}|${lv[5] ?? 0}|${settingsVersion}`
  if (prev && prev.key === key) return prev

  const bars: Bar[] = [], idx: number[] = [], times: number[] = []
  for (let i = from; i <= to; i++) {
    const v = bs.valueAt(i)
    if (!v || v[1] == null || v[4] == null) continue
    const t = v[0] + tzOffset(tz, v[0])
    bars.push({ time: t, open: v[1], high: v[2], low: v[3], close: v[4], volume: v[5] ?? 0 })
    idx.push(i)
    times.push(t)
  }
  if (!bars.length) return null
  const gaps: number[] = []
  for (let i = 1; i < bars.length; i++) gaps.push(bars[i].time - bars[i - 1].time)
  gaps.sort((x, y) => x - y)
  const interval = gaps[Math.floor(gaps.length / 2)] || 60
  const intraday = interval < DAY
  const s = settings
  const days = byDay(bars)
  const today = days.get(day) ?? []
  const oneMinute = res === "1"
  // the auto trader takes its levels from the lines even when they are not drawn
  const fromOpen = s.levelFrom === "open"
  const wanted = (s.opening || s.paper || s.day || (s.bubbles && s.buNear)) && intraday
  const atOpen = wanted && fromOpen ? dayOpenSetup(today) : null
  const setups = !wanted ? [] : fromOpen ? (atOpen ? [atOpen] : []) : openingSetups(symbol, new Map([[day, today]]), oneMinute)
  return {
    key, symbol, res, tz, day, bars, idx, times, interval, dayStart, nextStart: nextStart <= last ? nextStart : null,
    structure: (s.structure || s.orderBlocks) && bars.length >= 5 ? detectStructure(bars) : null,
    fvgs: s.fvg && today.length >= 3 ? detectFvgs(today) : [],
    tpo: s.tpo && intraday && today.length ? buildProfiles(today) : [],
    va: s.va && intraday ? valueProfiles(days, s).filter((p) => Math.floor(p.start_chart / DAY) === day) : [],
    setups,
    needOneMinute: (s.opening || (s.bubbles && s.buNear)) && intraday && !fromOpen && !oneMinute && !setups.length,
  }
}

// ---------- volume footprint: TradingView's own rows, read from the chart's footprint study ----------
type Footprint = { at: number; key: string; sig: string; state: Reading["state"]; candles: FpCandle[]; before: Flow[]; zones: Zone[]; rules: Rules; method: string | null; closed: Signal["candle"] }

/** The study behind the Volume footprint chart type, if this chart is one. */
function footprintStudy(c: Tv): Tv | null {
  try {
    const st = c.chartModel().mainSeries().activeStudyBinding?.()
    return typeof st?.volumeSideMethod === "function" && typeof st.graphics === "function" ? st : null
  } catch {
    return null
  }
}

/**
 * The active day's footprints, read twice a second. They come from this chart, or from another chart of
 * the layout with the same symbol and timeframe, so a plain candle chart can show the zones too.
 */
function readFootprint(c: Tv, d: Data, prev: Footprint | null): Footprint | null {
  if (!settings.footprint && !settings.bubbles && !settings.absorption) return null
  const now = Date.now()
  if (prev && prev.key === d.key && now - prev.at < 500) return prev
  const empty = (state: Reading["state"]): Footprint => ({ at: now, key: d.key, sig: state, state, candles: [], before: [], zones: [], rules: RULES, method: null, closed: null })
  if (d.interval >= DAY) return empty("intraday")
  const src = [c, ...charts()].find((x) => {
    try { return (x === c || (String(x.symbol()) === d.symbol && String(x.resolution()) === d.res)) && footprintStudy(x) } catch { return false }
  })
  if (!src) return empty("need-footprint")
  const study = footprintStudy(src)
  const ms = src.chartModel().mainSeries()
  const bs = ms.bars()
  const inp = ms.properties().childs().volFootprintStyle?.childs().inputs?.state() ?? {}
  const num = (v: unknown, or: number) => (Number.isFinite(Number(v)) && v != null ? Number(v) : or)
  const rules: Rules = {
    ratioPct: num(inp.imbalancePercent, RULES.ratioPct), stacked: num(inp.stackedImbalanceCount, RULES.stacked),
    minVolume: num(inp.minimal_imbalance_volume, RULES.minVolume), ignoreZeros: !!inp.ignore_zero_volume_for_imbalance_calc,
  }
  const rowSize = Number(study.rowSize())
  const lastIdx = bs.lastIndex()
  let liveTime: number | null = null
  const candles: FpCandle[] = []
  const before: Flow[] = []      // earlier days, for the bubbles and absorption to compare with
  let closed: Signal["candle"] = null      // the newest closed candle, if it is the last or last but one on the chart
  study.graphics().footprints().forEach((set: Tv) => set.forEach((f: Tv) => {
    const v = bs.valueAt(f.index)
    if (!v || !f.levels?.length) return
    const time = v[0] + tzOffset(d.tz, v[0])
    if (Math.floor(time / DAY) < d.day && (settings.bubbles || settings.absorption)) {
      let b = 0, s = 0
      for (const l of f.levels as Level[]) { b += l.buyVolume || 0; s += l.sellVolume || 0 }
      before.push({ time, total: b + s, delta: b - s })
    }
    if (Math.floor(time / DAY) !== d.day) return
    const live = f.index === lastIdx && now / 1000 < v[0] + d.interval
    if (live) liveTime = time
    const rows = buildRows(f.levels as Level[], rowSize, rules)
    const buy = rows.reduce((a, r) => a + r.buy, 0), sell = rows.reduce((a, r) => a + r.sell, 0)
    const stacks = findStacks(rows, rowSize, rules.stacked)
    if (!live && f.index >= lastIdx - 1 && v[0] > (closed?.t ?? 0)) closed = { t: v[0], prevT: bs.valueAt(f.index - 1)?.[0] ?? null, verdict: verdict({ stacks }), o: v[1], h: v[2], l: v[3], c: v[4] }
    candles.push({
      time, live, open: v[1], high: v[2], low: v[3], close: v[4], rowSize, rows, stacks,
      buy, sell, delta: buy - sell, cvd: f.summary?.sessionCVD ?? null, poc: f.poc ?? null, vah: f.vah ?? null, val: f.val ?? null,
    })
  }))
  if (!candles.length) return empty("loading")
  candles.sort((a, b) => a.time - b.time)
  before.sort((a, b) => a.time - b.time)
  const today = d.bars.filter((b) => Math.floor(b.time / DAY) === d.day)
  // TradingView only sends its CVD with the summary table on; from the open, the running delta is the same sum
  if (candles[0].time === today[0]?.time && candles.length === today.length) {
    let sum = 0
    for (const k of candles) { sum += k.delta; k.cvd ??= sum }
  }
  const zones = findZones(candles, today, liveTime)
  const last = candles[candles.length - 1]
  const sig = [candles.length, before.length, rowSize, JSON.stringify(rules), last.time, last.live, last.buy, last.sell, last.rows.length,
    zones.map((z) => `${z.time},${z.bull},${z.bottom},${z.top},${z.brokenAt},${z.live}`).join(";")].join("|")
  let method: string | null = null
  try { method = study.volumeSideMethod().value() } catch {}
  return { at: now, key: d.key, sig, state: "ok", candles, before, zones, rules, method, closed }
}

function mapper(c: Tv, d: Data) {
  const model = c.chartModel()
  const ts = model.timeScale()
  const ms = model.mainSeries()
  const ps = ms.priceScale()
  const fv = ms.firstValue()
  const spacing = ts.barSpacing()
  const xi = (i: number) => ts.indexToCoordinate(d.idx[i]) as number
  const { times } = d
  const n = times.length
  const toX = (t: number): number | null => {
    if (t <= times[0]) return xi(0) - ((times[0] - t) / d.interval) * spacing
    if (t >= times[n - 1]) return xi(n - 1) + ((t - times[n - 1]) / d.interval) * spacing
    let lo = 0, hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (times[mid] <= t) lo = mid
      else hi = mid
    }
    if (times[lo] === t) return xi(lo)
    // between two bars (an overnight gap): at most one bar's width past the earlier one
    const f = Math.min(1, (t - times[lo]) / d.interval)
    return xi(lo) + f * spacing
  }
  const toY = (p: number): number | null => {
    if (fv == null) return null
    const y = ps.priceToCoordinate(p, fv)
    return Number.isFinite(y) ? y : null
  }
  // the active day's strip on screen: from its first candle's left edge to the next day's first candle
  const left = (ts.indexToCoordinate(d.dayStart) as number) - spacing / 2
  const right = d.nextStart != null ? (ts.indexToCoordinate(d.nextStart) as number) - spacing / 2 : (ts.width() as number)
  return { toX, toY, w: ts.width() as number, h: ps.height() as number, spacing, fv, left, right }
}

function paneHost(c: Tv): HTMLElement | null {
  try {
    const pw = c.chartWidget().paneWidgets()[0]
    const canvas: HTMLCanvasElement = pw.canvasElement()
    return canvas?.parentElement ?? null
  } catch {
    return null
  }
}

const dayName = (day: number) =>
  new Date(day * DAY * 1000).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })

function render(c: Tv) {
  let st = states.get(c)
  if (!st) {
    const svg = document.createElementNS(SVGNS, "svg") as SVGSVGElement
    svg.setAttribute("data-nselab", "studies")
    svg.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:3;overflow:hidden"
    const trades = svg.cloneNode() as SVGSVGElement
    trades.style.zIndex = "4"
    trades.addEventListener("pointerdown", (e) => grab(c, trades, e))
    // TradingView must not pan or select under a tag you are holding
    for (const t of ["mousedown", "touchstart", "click", "dblclick"]) trades.addEventListener(t, (e) => e.stopPropagation())
    st = { day: null, trades, tradeSig: "", svg, host: null, data: null, sig: "", clip: `nselab-day-${++clipIds}`, fp: null }
    states.set(c, st)
  }
  if (!settings.on) {
    st.svg.remove()
    st.sig = ""
    st.fp = null
  }
  const showTrades = (settings.paper && tradeList.length > 0) || (settings.on && settings.day && dayPrefs.lines && !!st.day?.msg.result?.lines.length)
  if (!showTrades) {
    st.trades.remove()
    st.tradeSig = ""
  }
  if (!settings.on && !showTrades) return
  try { if (!c.chartModel?.()) return } catch { return }
  const host = paneHost(c)
  if (!host) return
  const moved = st.host !== host
  if (settings.on && (moved || !st.svg.isConnected)) {
    host.appendChild(st.svg)
    st.sig = ""
  }
  if (showTrades && (moved || !st.trades.isConnected)) {
    host.appendChild(st.trades)
    st.tradeSig = ""
  }
  st.host = host
  st.data = readData(c, st.data)
  const d = st.data
  if (!d) {
    if (st.sig !== "empty") st.svg.innerHTML = st.trades.innerHTML = ""
    st.sig = "empty"
    st.tradeSig = ""
    return
  }
  if (showTrades) drawTrades(st, d, mapper(c, d))
  if (!settings.on) return
  try { st.fp = readFootprint(c, d, st.fp) } catch { st.fp = null }
  const m = mapper(c, d)
  const pal = palette()
  // redraw only when the view moved, the bars changed or a setting changed
  const sig = [d.key, m.w, m.h, m.spacing, m.left.toFixed(2), m.toY(d.bars[0].close)?.toFixed(2), m.toY(d.bars[0].close * 1.01)?.toFixed(2), pal === DARK, st.fp?.sig].join("|")
  if (sig === st.sig) return
  st.sig = sig
  const { toX, toY, w, h } = m
  const s = settings
  const col = (v: string) => pal[v] ?? pal["--muted-foreground"]
  const since = d.day * DAY
  const ctx: LayerCtx = { bars: d.bars, toX, toY, w, h, col, day: d.day }
  let out = ""
  if (s.va && d.va.length) {
    out += renderValueArea(ctx, d.va, { vaLines: s.vaLines, vaBars: s.vaBars } as ToolboxSettings["trade"], true)
  }
  if (s.tpo && d.tpo.length) {
    out += renderProfiles(d.tpo, toX, toY, w, {
      fill: col("--muted-foreground"), poc: col("--sell"), va: col("--buy"), ib: col("--chart-3"), text: col("--muted-foreground"), bg: col("--background"),
    })
  }
  if (s.opening && d.setups.length) {
    out += renderOpeningLines(ctx, d.setups, {
      enabled: true, combo: s.levelFrom !== "open", startLine: true, doji: true, levels: true, step: s.step, band: s.band, bandPts: s.bandPts,
      moves: s.moves, allDays: false, labels: s.levelLabels, bandLabels: false,
    })
  }
  if (s.fvg && d.fvgs.length) {
    out += renderFvgs(d.fvgs, toX, toY, w, { hideFilled: s.fvgHideFilled, bull: col("--profit"), bear: col("--loss"), bg: col("--background") })
  }
  if ((s.structure || s.orderBlocks) && d.structure) {
    out += renderStructure(d.structure, toX, toY, w, {
      bos: s.structure && s.bos, choch: s.structure && s.choch, swings: s.structure && s.swings,
      blocks: s.orderBlocks, hideBroken: s.obHideBroken,
      bull: col("--profit"), bear: col("--loss"), choch_: col("--choch"), muted: col("--muted-foreground"), bg: col("--background"),
    }, since)
  }
  if (s.footprint && st.fp?.candles.length) {
    out += renderFootprint(ctx, st.fp.candles, st.fp.zones, m.spacing, { zones: s.fpZones, hideBroken: s.fpHideBroken, rows: s.fpRows })
  }
  if (s.bubbles && st.fp?.candles.length) {
    const start = d.setups[0]?.start
    // "only at the levels" with no starting line (a doji opening, or not known yet): nothing to be near to
    const found = s.buNear && start == null ? [] : findBubbles(st.fp.candles, st.fp.before, {
      measure: s.buMeasure, look: s.buLook, three: s.buThree, small: s.buSmall, medium: s.buMedium, large: s.buLarge, balanced: s.buBalanced, place: s.buPlace, wait: s.buWait,
      near: s.buNear && start != null ? { start, step: s.step, band: s.bandPts } : null,
    })
    out += renderBubbles(ctx, found, { size: s.buSize, label: s.buLabel, arrows: s.buArrows })
  }
  const absorbed = s.absorption && st.fp?.candles.length ? findAbsorption(st.fp.candles, st.fp.before, { minPct: s.abPct, minVolume: s.abVolume }) : []
  out += renderAbsorption(ctx, absorbed, m.spacing)
  const deltaRow = s.footprint && s.fpDelta && !!st.fp?.candles.length
  if (deltaRow) out += renderDeltaRow(ctx, st.fp!.candles, m.spacing) + renderAbsorptionTags(ctx, absorbed, m.spacing)
  // everything stays inside the active day's strip, so nothing spills onto the days around it
  const x0 = Math.max(0, m.left), x1 = Math.min(w, m.right)
  const muted = col("--muted-foreground"), bg = col("--background")
  const tag = (x: number, y: number, t: string) =>
    `<text x="${x}" y="${y}" font-size="10" font-family="Inter, system-ui" fill="${muted}" paint-order="stroke" stroke="${bg}" stroke-width="3">${t}</text>`
  let labels = ""
  const foot = h - (deltaRow ? DELTA_ROW + (absorbed.length ? TAG_ROW : 0) : 0)   // the tags sit above the row and its marks
  if (x1 - x0 > 60) labels += tag(x0 + 6, foot - 22, `NSE Lab · ${dayName(d.day)}${deltaRow ? " · bottom row: Delta ÷ Volume %" : ""}`)
  if (d.needOneMinute) labels += tag(8, foot - 8, "NSE Lab · opening lines: open this day once on the 1-minute chart")
  if ((s.bubbles || s.absorption) && st.fp?.state === "need-footprint") labels += tag(8, foot - 36, "NSE Lab · bubbles and absorption: set the chart type to Volume footprint")
  st.svg.setAttribute("width", String(w))
  st.svg.setAttribute("height", String(h))
  st.svg.setAttribute("viewBox", `0 0 ${w} ${h}`)
  st.svg.innerHTML = x1 > x0
    ? `<defs><clipPath id="${st.clip}"><rect x="${x0}" y="0" width="${x1 - x0}" height="${h}"/></clipPath></defs><g clip-path="url(#${st.clip})">${out}</g>${labels}`
    : labels
}

// ---------- paper trades on the chart ----------
let tradeList: TradeLine[] = []
let drag: { id: string; level: "sl" | "target"; price: number } | null = null

function drawTrades(st: ChartState, d: Data, m: ReturnType<typeof mapper>) {
  const list = (settings.paper ? tradeList : [])
    .filter((l) => l.symbol === d.symbol && Math.floor(chartTime(l.entryAt) / DAY) === d.day)
    .map((l) => (drag?.id === l.id ? { ...l, [drag.level]: drag.price } : l))
  const day = st.day?.msg
  const result = settings.on && settings.day && dayPrefs.lines && day?.symbol === d.symbol && day.res === d.res && day.date === iso(d.day) ? day.result : null
  if (result) list.unshift(...result.lines)
  const pal = palette()
  const sig = JSON.stringify([list, result?.net, d.key, m.w, m.h, m.spacing, m.left.toFixed(2), m.toY(d.bars[0].close)?.toFixed(2), m.toY(d.bars[0].close * 1.01)?.toFixed(2), pal === DARK])
  if (sig === st.tradeSig) return
  st.tradeSig = sig
  const ctx: LayerCtx = { bars: d.bars, toX: m.toX, toY: m.toY, w: m.w, h: m.h, col: (v) => pal[v] ?? pal["--muted-foreground"], day: d.day }
  st.trades.setAttribute("width", String(m.w))
  st.trades.setAttribute("height", String(m.h))
  st.trades.setAttribute("viewBox", `0 0 ${m.w} ${m.h}`)
  st.trades.innerHTML = (list.length ? renderTradeLines(ctx, list) : "") + (result?.lines.length ? renderDayTotals(m.w, m.h, ctx.col, {
    date: iso(d.day), trades: result.lines.length, orders: result.orders, wins: result.wins, closed: result.trades.length, points: result.points,
    moved: result.modelled ? result.moved : null, name: chartNameOf(result.lines[0].label), net: result.net,
  }) : "")
}

/** Drag a stop or target tag to move it; click the entry tag to exit. paper.js owns the account and does it. */
function grab(c: Tv, svg: SVGSVGElement, e: PointerEvent) {
  const el = (e.target as Element).closest<SVGGElement>("[data-level]")
  if (!el || e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const id = el.dataset.id!, level = el.dataset.level as "sl" | "target" | "exit"
  const y0 = e.clientY
  const priceAt = (ev: PointerEvent): number | null => {
    try {
      const ms = c.chartModel().mainSeries()
      const p = ms.priceScale().coordinateToPrice(ev.clientY - svg.getBoundingClientRect().top, ms.firstValue())
      return Number.isFinite(p) ? Math.round(p * 20) / 20 : null
    } catch { return null }
  }
  const move = (ev: PointerEvent) => {
    ev.stopPropagation()
    if (level === "exit" || (!drag && Math.abs(ev.clientY - y0) < 3)) return
    const price = priceAt(ev)
    if (price != null) drag = { id, level, price }
  }
  const end = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move, true)
    window.removeEventListener("pointerup", end, true)
    window.removeEventListener("pointercancel", end, true)
    const moved = drag
    drag = null
    if (ev.type === "pointercancel") return
    if (level === "exit") {
      if (Math.abs(ev.clientY - y0) < 4) window.postMessage({ source: "nselab-page", paper: { exit: id } }, "*")
    } else if (moved) {
      tradeList = tradeList.map((l) => (l.id === id ? { ...l, [level]: moved.price } : l))   // no jump back while it saves
      window.postMessage({ source: "nselab-page", paper: { id, level, price: moved.price } }, "*")
    }
  }
  window.addEventListener("pointermove", move, true)
  window.addEventListener("pointerup", end, true)
  window.addEventListener("pointercancel", end, true)
}

// ---------- loop ----------
type Running = { stop: () => void }
const win = window as unknown as { __nselabStudies?: Running }
win.__nselabStudies?.stop()   // an older copy (before the extension reloaded) hands over to this one

let alive = true
let raf = 0
function quoteOf(c: Tv, activeSym: string): Quote | null {
  try {
    const ms = c.chartModel().mainSeries()
    const bs = ms.bars()
    if (!bs || bs.isEmpty?.()) return null
    const v = bs.valueAt(bs.lastIndex())
    if (!v || v[4] == null) return null
    let info: any = {}
    try { info = ms.symbolInfo() ?? {} } catch {}
    const symbol = String(c.symbol())
    return {
      symbol, name: String(info.name ?? ""), description: String(info.description ?? ""), type: String(info.type ?? ""),
      tz: String(info.timezone ?? "Asia/Kolkata"), res: String(c.resolution()),
      t: v[0], o: v[1], h: v[2], l: v[3], c: v[4], active: symbol === activeSym,
    }
  } catch { return null /* mid-load */ }
}
const activeSymbol = () => { try { return String((window as any).TradingViewApi?.activeChart?.().symbol()) } catch { return "" } }

// ---------- day results: the whole day on screen through the auto trader's rules, apart from the paper account ----------
let dayPrefs: DayPrefs = { ...DAY_DEFAULTS }
let dayModel: Partial<Model> = {}
let dayAt = 0
let daySent = ""
function readDay(c: Tv, st: ChartState) {
  const d = st.data, fp = st.fp
  const quote = quoteOf(c, "")
  if (!d || !quote || quote.symbol !== d.symbol || quote.res !== d.res) return
  const base = { symbol: d.symbol, res: d.res, date: iso(d.day), candles: 0, covered: 0, result: null }
  if (!settings.footprint || fp?.state !== "ok") {
    const state = !settings.footprint ? "off" : fp?.state ?? "loading"
    st.day = { key: state, msg: { ...base, state } }
    return
  }
  const liveT = fp.candles.find((k) => k.live)?.time ?? null
  const now = Date.now() / 1000
  const utc = (t: number) => t - tzOffset(d.tz, t)
  const today = d.bars.filter((b) => Math.floor(b.time / DAY) === d.day && b.time !== liveT && utc(b.time) + d.interval <= now)
  const verdicts = new Map(fp.candles.map((k) => [k.time, verdict(k)]))
  const stacks = new Map(fp.candles.map((k) => [k.time, k.stacks]))
  const setup = d.setups[0]
  const lines = setup?.start != null ? { start: setup.start, step: settings.step, band: settings.bandPts, fromOpen: setup.source === "open" } : null
  const last = today[today.length - 1]
  const key = JSON.stringify([base.symbol, base.res, base.date, today.length, last?.close, fp.candles.filter((k) => !k.live).map((k) => [k.time, ...k.stacks.map((z) => `${z.bull}${z.bottom}-${z.top}`)]), lines, setup?.doji, dayPrefs, dayModel])
  if (st.day?.key === key) return
  const moves = lines ? realMoves(today, lines.start, lines.step, lines.band) : []
  let m = 0, trend: 0 | 1 | -1 = 0
  const candles = today.map((b): DayCandle => {
    while (m < moves.length && moves[m].time <= b.time) trend = moves[m++].up ? 1 : -1
    return { t: utc(b.time), o: b.open, h: b.high, l: b.low, c: b.close, verdict: verdicts.get(b.time) ?? null, stacks: stacks.get(b.time) ?? [], trend }
  })
  st.day = { key, msg: {
    ...base, state: "ok", candles: candles.length, covered: candles.filter((k) => k.verdict).length,
    result: simulateDay(quote, candles, lines, !!setup?.doji, dayPrefs, dayModel),
  } }
}
function postDay() {
  const now = performance.now()
  if (now - dayAt < 500) return
  dayAt = now
  for (const c of charts()) {
    const st = states.get(c)
    if (!st) continue
    if (!settings.on || !settings.day) st.day = null
    else try { readDay(c, st) } catch { /* mid-load */ }
  }
  const st = activeState()
  if (!st?.day) return
  const sig = JSON.stringify(st.day.msg)
  if (sig === daySent) return
  daySent = sig
  window.postMessage({ source: "nselab-page", day: st.day.msg }, "*")
}

/** Every chart's newest closed footprint candle with the day's lines and trend, for the auto trader. */
const zoneCache = new WeakMap<object, { key: string; zones: Standing[] }>()
/** The zones standing after the newest closed candle, from the day's candles so far. */
function zonesNow(c: Tv, d: Data, fp: Footprint, t: number): Standing[] {
  const key = [d.symbol, d.res, d.day, t, fp.candles.length, fp.zones.length].join("|")
  const old = zoneCache.get(c)
  if (old?.key === key) return old.zones
  const until = t + tzOffset(d.tz, t)
  const stacks = new Map(fp.candles.map((k) => [k.time, k.stacks]))
  const all = standingZones(d.bars.filter((b) => Math.floor(b.time / DAY) === d.day && b.time <= until)
    .map((b) => ({ t: b.time - tzOffset(d.tz, b.time), o: b.open, h: b.high, l: b.low, c: b.close, stacks: stacks.get(b.time) ?? [] })))
  const zones = all[all.length - 1] ?? []
  zoneCache.set(c, { key, zones })
  return zones
}
const signalSent = new WeakMap<object, { sig: string; at: number }>()
let signalAt = 0
function postSignals() {
  const now = performance.now()
  if (!settings.paper || now - signalAt < 250) return
  signalAt = now
  const activeSym = activeSymbol()
  for (const c of charts()) {
    const st = states.get(c), d = st?.data
    const quote = quoteOf(c, activeSym)
    if (!st || !d || !quote || quote.symbol !== d.symbol || quote.res !== d.res) continue
    const on = settings.on && settings.footprint
    const otherDay = Math.floor((quote.t + tzOffset(d.tz, quote.t)) / DAY) !== d.day
    const candle = on && !otherDay ? st.fp?.closed ?? null : null
    const setup = d.setups[0]
    const lines = setup?.start != null ? { start: setup.start, step: settings.step, band: settings.bandPts } : null
    let trend: Signal["trend"] = 0
    if (lines && candle) {
      const until = candle.t + tzOffset(d.tz, candle.t)
      const moves = realMoves(d.bars.filter((b) => Math.floor(b.time / DAY) === d.day && b.time <= until), lines.start, lines.step, lines.band)
      if (moves.length) trend = moves[moves.length - 1].up ? 1 : -1
    }
    const signal: Signal = { state: !on ? "off" : otherDay ? "other-day" : st.fp?.state ?? "loading", quote, candle, zones: candle && st.fp ? zonesNow(c, d, st.fp, candle.t) : [], lines, doji: !!setup?.doji, trend }
    // on a change, and every two seconds so the panel knows the feed is alive
    const sig = JSON.stringify([signal.state, candle, signal.zones.length, lines, trend]), sent = signalSent.get(c)
    if (sent?.sig === sig && now - sent.at < 2000) continue
    signalSent.set(c, { sig, at: now })
    window.postMessage({ source: "nselab-page", signal }, "*")
  }
}

/**
 * Prices for the paper trading panel (paper.js, in the extension's world): the last candle of every
 * chart on screen, a few times a second, only when something changed.
 */
let quoteSig = ""
let quoteAt = 0
function postQuotes() {
  const now = performance.now()
  if (now - quoteAt < 250) return
  quoteAt = now
  const activeSym = activeSymbol()
  const quotes: Quote[] = []
  for (const c of charts()) {
    const q = quoteOf(c, activeSym)
    if (q) quotes.push(q)
  }
  const sig = JSON.stringify(quotes)
  if (sig === quoteSig) return
  quoteSig = sig
  window.postMessage({ source: "nselab-page", quotes }, "*")
}

/** The chart in front, for the footprint panel and the popup: at most twice a second, only on a change. */
let fpSig = ""
let fpAt = 0
function activeState(): ChartState | null {
  const a = (window as any).TradingViewApi?.activeChart?.()
  if (!a) return null
  const sym = String(a.symbol()), res = String(a.resolution())
  const c = charts().find((x) => x === a) ?? charts().find((x) => String(x.symbol()) === sym && String(x.resolution()) === res)
  const st: ChartState | undefined = c && states.get(c)
  return st ?? null
}
function activeFootprint(): { d: Data; fp: Footprint | null } | null {
  const st = activeState()
  return st?.data ? { d: st.data, fp: st.fp } : null
}
function postFootprint(force = false) {
  const now = performance.now()
  if (!force && now - fpAt < 500) return
  fpAt = now
  const cur = activeFootprint()
  if (!cur) return
  const { d, fp } = cur
  const candle = fp?.candles[fp.candles.length - 1] ?? null
  const away = (z: Zone) => (candle ? Math.max(z.bottom - candle.close, candle.close - z.top, 0) : 0)
  const footprint: Reading = {
    state: !settings.on || !settings.footprint ? "off" : fp?.state ?? "loading",
    symbol: d.symbol, res: d.res, date: iso(d.day), candle,
    zones: (fp?.zones ?? []).filter((z) => z.brokenAt == null).sort((x, y) => away(x) - away(y)).slice(0, 4),
    rules: fp?.rules ?? RULES, method: fp?.method ?? null,
  }
  const sig = JSON.stringify(footprint)
  if (!force && sig === fpSig) return
  fpSig = sig
  window.postMessage({ source: "nselab-page", footprint }, "*")
}

const step = () => {
  try { postQuotes() } catch {}
  for (const c of charts()) {
    try { render(c) } catch { /* TradingView is mid-load or changed its internals: try again next frame */ }
  }
  try { postFootprint() } catch {}
  try { postSignals() } catch {}
  try { postDay() } catch {}
}
const tick = () => {
  if (!alive) return
  step()
  raf = requestAnimationFrame(tick)
}
// a tab in the background gets no animation frames: keep paper stops, targets and auto trades going, slower
const background = setInterval(() => { if (document.hidden) step() }, 1000)

const onMessage = (e: MessageEvent) => {
  if (e.source !== window || e.data?.source !== "nselab-ext") return
  try {
    if (e.data.want === "footprint") postFootprint(true)
    if (e.data.want === "footprint-csv") {
      const cur = activeFootprint()
      if (cur?.fp) window.postMessage({ source: "nselab-page", footprintDay: { symbol: cur.d.symbol, res: cur.d.res, date: iso(cur.d.day), candles: cur.fp.candles } }, "*")
    }
  } catch { /* mid-load */ }
  if (Array.isArray(e.data.trades)) tradeList = e.data.trades
  if (e.data.day) {
    dayPrefs = { ...DAY_DEFAULTS, ...e.data.day.rules }
    dayModel = e.data.day.model ?? {}
    daySent = ""
  }
  if (!e.data.settings) return
  settings = { ...DEFAULTS, ...e.data.settings }
  settingsVersion++
}
window.addEventListener("message", onMessage)
window.postMessage({ source: "nselab-page", want: "settings" }, "*")
window.postMessage({ source: "nselab-page", want: "trades" }, "*")
window.postMessage({ source: "nselab-page", want: "day" }, "*")
raf = requestAnimationFrame(tick)

win.__nselabStudies = {
  stop() {
    alive = false
    cancelAnimationFrame(raf)
    clearInterval(background)
    window.removeEventListener("message", onMessage)
    document.querySelectorAll('svg[data-nselab="studies"]').forEach((el) => el.remove())
  },
}
