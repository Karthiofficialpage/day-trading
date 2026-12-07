"use client"

import * as React from "react"
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  TickMarkType,
} from "lightweight-charts"
import { useTheme } from "next-themes"

import { toast } from "sonner"

import { ChartToolbar, type Levels, type Studies } from "@/components/charts/chart-toolbar"
import { COLORS, Mapper, ONE_CLICK, RISK_TOOLS, renderDrawing, riskLevels, riskStatus, type Drawing, type Point, type ToolType } from "@/components/charts/drawings"
import { detectFvgs, renderFvgs, type Fvg } from "@/components/charts/fvg"
import { detectStructure, renderStructure, type Structure } from "@/components/charts/smc"
import { buildProfiles, renderProfiles, type TpoProfile } from "@/components/charts/tpo"
import { HoverCard, type HoverInfo } from "@/components/charts/hover-card"
import type { LayerCtx } from "@/components/charts/opening-lines"
import { useToolbox } from "@/lib/toolbox"
import { Input } from "@/components/ui/input"
import type { Bar, LinePoint, Marker } from "@/lib/api"
import { price as fmtPrice } from "@/lib/format"
import { cn } from "@/lib/utils"

export type Overlay = { key: string; label: string; data: LinePoint[]; color?: string; dashed?: boolean }
export type PriceLineSpec = { price: number; color: "buy" | "sell" | "profit" | "loss" | "muted"; title: string; dashed?: boolean }
export type ChartHandle = { update: (bar: Bar) => void; fit: () => void; scrollToTime: (t: number) => void }

const OVERLAY_COLORS = ["--buy", "--sell", "--chart-3", "--profit", "--loss"]
const DAY = 86400

/** Resolve a CSS colour variable (oklch etc.) to rgba() that canvas and SVG images understand. */
function cssColor(name: string, alpha?: number): string {
  if (typeof window === "undefined") return "#888"
  const raw = name.startsWith("--") ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888" : name
  const c = document.createElement("canvas")
  c.width = c.height = 1
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#000"
  ctx.fillStyle = raw
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
  return `rgba(${r}, ${g}, ${b}, ${alpha ?? +(a / 255).toFixed(3)})`
}

function sessionRanges(spec?: string): [number, number][] {
  if (!spec || spec === "all") return []
  return spec.split(",").map((p) => {
    const [a, b] = p.split("-").map((x) => {
      const [h, m] = x.trim().split(":").map(Number)
      return h * 60 + m
    })
    return [a, b] as [number, number]
  })
}

/** Per-bar day statistics: day open, running high/low, previous bar close, previous day's close. */
function dayStats(bars: Bar[]) {
  const out = new Map<number, { dayOpen: number; dayHigh: number; dayLow: number; prevClose: number | null; prevDayClose: number | null; idx: number }>()
  let day = -1, open = 0, hi = -Infinity, lo = Infinity, prevDayClose: number | null = null, lastClose: number | null = null
  bars.forEach((b, i) => {
    const d = Math.floor(b.time / DAY)
    if (d !== day) {
      prevDayClose = lastClose
      day = d
      open = b.open
      hi = -Infinity
      lo = Infinity
    }
    hi = Math.max(hi, b.high)
    lo = Math.min(lo, b.low)
    out.set(b.time, { dayOpen: open, dayHigh: hi, dayLow: lo, prevClose: i ? bars[i - 1].close : null, prevDayClose, idx: i })
    lastClose = b.close
  })
  return out
}

/** Previous complete day's high / low / close, and today's open, relative to the last bar. */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** Time axis labels (chart time is IST wall clock as UTC): HH:MM inside a day, "2 Dec" at a day's start. */
function axisLabel(time: Time, type: TickMarkType) {
  const d = new Date(Number(time) * 1000)
  if (type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds)
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
  if (type === TickMarkType.DayOfMonth) return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`
  if (type === TickMarkType.Month) return MON[d.getUTCMonth()]
  return String(d.getUTCFullYear())
}

const OPEN_SEC = 555 * 60 // 09:15
const CLOSE_SEC = 930 * 60 // 15:30

/** Empty slots from the focus day's next candle to 15:30, so the axis always shows the full day. */
function futureSlots(bars: Bar[], focus?: { day: number; step: number }) {
  if (!focus) return []
  const start = focus.day * DAY + OPEN_SEC, end = focus.day * DAY + CLOSE_SEC
  const last = bars.at(-1)?.time ?? 0
  const out: number[] = []
  for (let t = start; t < end; t += focus.step) if (t > last) out.push(t)
  return out
}

/** Bar spacing that leaves room for a time label every 5 minutes (1-minute candles), or every candle. */
export function spacingFor(step: number) {
  return step <= 60 ? 14 : step < 3600 ? 46 : 60
}

function dayLevels(bars: Bar[], focusDay?: number) {
  if (!bars.length) return null
  const lastDay = focusDay ?? Math.floor(bars[bars.length - 1].time / DAY)
  const today = bars.filter((b) => Math.floor(b.time / DAY) === lastDay)
  const before = bars.filter((b) => Math.floor(b.time / DAY) < lastDay)
  const prevDay = before.length ? Math.floor(before[before.length - 1].time / DAY) : null
  const prev = prevDay == null ? [] : before.filter((b) => Math.floor(b.time / DAY) === prevDay)
  return {
    open: today[0]?.open,
    pdh: prev.length ? Math.max(...prev.map((b) => b.high)) : undefined,
    pdl: prev.length ? Math.min(...prev.map((b) => b.low)) : undefined,
    pdc: prev.length ? prev[prev.length - 1].close : undefined,
  }
}

/** Per-bar delta and the day's cumulative delta. With volume: volume x (close-open)/(high-low);
 *  without volume (index data): price delta = close - previous close, in points. */
function deltaSeries(bars: Bar[]) {
  const hasVol = bars.some((b) => (b.volume ?? 0) > 0)
  const hist: { time: UTCTimestamp; value: number; color?: string }[] = []
  const cum: { time: UTCTimestamp; value: number }[] = []
  let day = -1, total = 0
  bars.forEach((b, i) => {
    const d = Math.floor(b.time / DAY)
    if (d !== day) {
      day = d
      total = 0
    }
    const sameDay = i > 0 && Math.floor(bars[i - 1].time / DAY) === d
    const v = hasVol
      ? ((b.volume ?? 0) * (b.close - b.open)) / (b.high - b.low || 1)
      : b.close - (sameDay ? bars[i - 1].close : b.open)
    total += v
    hist.push({ time: b.time as UTCTimestamp, value: Math.round(v * 100) / 100 })
    cum.push({ time: b.time as UTCTimestamp, value: Math.round(total * 100) / 100 })
  })
  return { hist, cum, hasVol }
}

function runningSeries(bars: Bar[]) {
  const hi: { time: UTCTimestamp; value: number }[] = []
  const lo: { time: UTCTimestamp; value: number }[] = []
  let day = -1, h = -Infinity, l = Infinity
  for (const b of bars) {
    const d = Math.floor(b.time / DAY)
    if (d !== day) {
      day = d
      h = -Infinity
      l = Infinity
    }
    h = Math.max(h, b.high)
    l = Math.min(l, b.low)
    hi.push({ time: b.time as UTCTimestamp, value: h })
    lo.push({ time: b.time as UTCTimestamp, value: l })
  }
  return { hi, lo }
}

export function CandleChart({
  bars,
  overlays = [],
  markers = [],
  priceLines = [],
  sessions,
  className,
  handleRef,
  showVolume = false,
  tools = false,
  storageKey = "NIFTY",
  lotSize = 65,
  onCut,
  cutting,
  onCutting,
  layers,
  candleCard = true,
  onLayerClick,
  focus,
  onNeedOlder,
}: {
  bars: Bar[]
  overlays?: Overlay[]
  markers?: Marker[]
  priceLines?: PriceLineSpec[]
  sessions?: string
  className?: string
  handleRef?: React.RefObject<ChartHandle | null>
  showVolume?: boolean
  tools?: boolean
  storageKey?: string
  lotSize?: number
  /** Bar replay: called with the chart time the user cut at. */
  onCut?: (time: number) => void
  /** Controlled bar-replay pick mode (when given, the toggle lives outside the chart, e.g. a replay bar). */
  cutting?: boolean
  onCutting?: (v: boolean) => void
  /** Extra SVG drawn over the candles (e.g. strategy toolbox layers). */
  layers?: (ctx: LayerCtx) => string
  /** Show the floating candle details card on hover. */
  candleCard?: boolean
  /** Click on a layer element tagged data-layer="..." (e.g. a trade's #n tag). */
  onLayerClick?: (key: string) => void
  /** Replay: the day being traded (chart epoch day) and the candle size in seconds. The axis runs to
   *  15:30 of that day even before the candles get there, each new day opens at 09:15 pinned to the
   *  left, and every overlay belongs to that day. */
  focus?: { day: number; step: number }
  /** Scrolled to the left edge of the loaded candles: load older ones (prepended; the view stays put). */
  onNeedOlder?: () => void
}) {
  const focusRef = React.useRef(focus)
  React.useLayoutEffect(() => {
    focusRef.current = focus
  }, [focus])
  const pad = React.useRef<number[]>([]) // empty future slots of the focus day (whitespace)
  const pinned = React.useRef("")
  const waitKey = React.useRef("")
  const staleBars = React.useRef<Bar[] | null>(null)
  const layerClick = React.useRef(onLayerClick)
  React.useLayoutEffect(() => {
    layerClick.current = onLayerClick
  }, [onLayerClick])
  const olderRef = React.useRef(onNeedOlder)
  React.useLayoutEffect(() => {
    olderRef.current = onNeedOlder
  }, [onNeedOlder])
  const layersRef = React.useRef(layers)
  React.useLayoutEffect(() => {
    layersRef.current = layers
  }, [layers])
  const wrap = React.useRef<HTMLDivElement>(null)
  const el = React.useRef<HTMLDivElement>(null)
  const svgRef = React.useRef<SVGSVGElement>(null)
  const chart = React.useRef<IChartApi | null>(null)
  const candles = React.useRef<ISeriesApi<"Candlestick"> | null>(null)
  const shade = React.useRef<ISeriesApi<"Histogram"> | null>(null)
  const volume = React.useRef<ISeriesApi<"Histogram"> | null>(null)
  const runHi = React.useRef<ISeriesApi<"Line"> | null>(null)
  const runLo = React.useRef<ISeriesApi<"Line"> | null>(null)
  const lines = React.useRef<Map<string, ISeriesApi<"Line">>>(new Map())
  const markerApi = React.useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const pls = React.useRef<IPriceLine[]>([])
  const levelLines = React.useRef<IPriceLine[]>([])
  const live = React.useRef<Bar[]>([])
  const stats = React.useRef(dayStats([]))
  const overlayMap = React.useRef<Map<string, Map<number, number>>>(new Map())
  const { resolvedTheme } = useTheme()

  const [legend, setLegend] = React.useState<Bar | null>(null)
  const [hover, setHover] = React.useState<HoverInfo | null>(null)
  // what is shown comes from the shared toolbox settings (toggled from the chart's layers bar)
  const view = useToolbox().chart
  const levels: Levels = React.useMemo(() => ({ running: view.running, prevDay: view.prevDay, open: view.open }), [view.running, view.prevDay, view.open])
  const studies: Studies = React.useMemo(
    () => ({
      volume: showVolume && view.volume, delta: view.delta, tpo: view.tpo, fvg: view.fvg, fvgHideFilled: view.fvgHideFilled, fvgAllDays: view.fvgAllDays,
      structure: view.structure, bos: view.bos, choch: view.choch, swingLabels: view.swingLabels, orderBlocks: view.orderBlocks,
      obHideBroken: view.obHideBroken, smcAllDays: view.smcAllDays,
    }),
    [showVolume, view.volume, view.delta, view.tpo, view.fvg, view.fvgHideFilled, view.fvgAllDays,
      view.structure, view.bos, view.choch, view.swingLabels, view.orderBlocks, view.obHideBroken, view.smcAllDays],
  )
  const deltaHist = React.useRef<ISeriesApi<"Histogram"> | null>(null)
  const deltaCum = React.useRef<ISeriesApi<"Line"> | null>(null)
  const profiles = React.useRef<TpoProfile[]>([])
  const fvgs = React.useRef<Fvg[]>([])
  const structure = React.useRef<Structure | null>(null)
  const [cutInner, setCutInner] = React.useState(false)
  const cut = cutting ?? cutInner
  const cuttingCb = React.useRef(onCutting)
  React.useLayoutEffect(() => {
    cuttingCb.current = onCutting
  }, [onCutting])
  const setCut = React.useCallback((v: boolean) => (cuttingCb.current ? cuttingCb.current(v) : setCutInner(v)), [])
  const cutX = React.useRef<number | null>(null)
  const riskState = React.useRef<Map<string, string>>(new Map())
  /** Track each target/stop drawing; toast when one moves to "target" or "stop" (not on first sight). */
  const checkRisk = React.useRef((bs: Bar[]) => {
    for (const d of drawings.current) {
      if (!RISK_TOOLS.includes(d.type)) continue
      const now = riskStatus(d, bs).state
      const before = riskState.current.get(d.id)
      riskState.current.set(d.id, now)
      if (before && before !== now && (now === "target" || now === "stop")) {
        const { long, entry, target, stop } = riskLevels(d)
        const msg = `${long ? "Long" : "Short"} ${fmtPrice(entry)}: ${now === "target" ? `target ${fmtPrice(target)} hit` : `stop ${fmtPrice(stop)} hit`}`
        if (now === "target") toast.success(msg)
        else toast.error(msg)
      }
    }
  })
  const hasVolume = bars.some((b) => (b.volume ?? 0) > 0)

  // drawing state (refs drive the render loop; state drives the toolbar)
  const [tool, setTool] = React.useState<ToolType>("cursor")
  // picking a bar to replay from: leave any drawing tool
  React.useEffect(() => {
    cutX.current = null
    if (cut) setTool("cursor")
  }, [cut])
  const [magnet, setMagnet] = React.useState(true)
  const [locked, setLocked] = React.useState(false)
  const [hidden, setHidden] = React.useState(false)
  const [color, setColor] = React.useState(COLORS[0])
  const [selected, setSelected] = React.useState<string | null>(null)
  const [count, setCount] = React.useState(0)
  const [textAt, setTextAt] = React.useState<{ x: number; y: number; point: Point } | null>(null)
  const drawings = React.useRef<Drawing[]>([])
  const draft = React.useRef<Drawing | null>(null)
  const downAt = React.useRef<{ x: number; y: number } | null>(null)
  const drag = React.useRef<{ id: string; part: string; start: Point; orig: Point[] } | null>(null)
  const st = React.useRef({ tool, magnet, locked, hidden, color, selected, studies, cut })
  React.useLayoutEffect(() => {
    st.current = { tool, magnet, locked, hidden, color, selected, studies, cut }
  }, [tool, magnet, locked, hidden, color, selected, studies, cut])
  const [inset, setInset] = React.useState({ right: 60, bottom: 28 })

  const sess = React.useMemo(() => (view.sessions ? sessionRanges(sessions) : []), [sessions, view.sessions])
  const key = `nselab.drawings.${storageKey}`

  const save = React.useCallback(() => {
    localStorage.setItem(key, JSON.stringify(drawings.current))
    setCount(drawings.current.length)
  }, [key])

  React.useEffect(() => {
    if (!tools) return
    try {
      drawings.current.splice(0, drawings.current.length, ...JSON.parse(localStorage.getItem(key) || "[]"))
    } catch {
      drawings.current.splice(0)
    }
    setCount(drawings.current.length)
  }, [key, tools])

  // ---------- create the chart once ----------
  React.useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: {
        timeVisible: true, secondsVisible: false, rightOffset: 8, borderVisible: false,
        // labels are "HH:MM" (5 characters): lets the axis fit a label every 5 minutes, and every minute when zoomed in
        tickMarkMaxCharacterLength: 5,
        tickMarkFormatter: axisLabel,
      },
      rightPriceScale: { borderVisible: false },
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
    })
    shade.current = c.addSeries(HistogramSeries, { priceScaleId: "sessions", lastValueVisible: false, priceLineVisible: false, base: 0 })
    c.priceScale("sessions").applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false })
    volume.current = c.addSeries(HistogramSeries, { priceScaleId: "volume", lastValueVisible: false, priceLineVisible: false, priceFormat: { type: "volume" } })
    c.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false })
    candles.current = c.addSeries(CandlestickSeries, { borderVisible: false })
    const step = { lineWidth: 1 as const, lineType: LineType.WithSteps, lineStyle: LineStyle.Dotted, priceLineVisible: false, crosshairMarkerVisible: false }
    runHi.current = c.addSeries(LineSeries, { ...step, title: "Day H" })
    runLo.current = c.addSeries(LineSeries, { ...step, title: "Day L" })
    markerApi.current = createSeriesMarkers(candles.current, [])
    c.subscribeCrosshairMove((p) => {
      const d = p.seriesData.get(candles.current!) as Bar | undefined
      const bar = d && "open" in d ? (d as Bar) : null
      setLegend(bar ?? live.current.at(-1) ?? null)
      if (!bar || !p.point) return setHover(null)
      const s = stats.current.get(Number(p.time))
      const ind: { label: string; value: number }[] = []
      for (const [label, m] of overlayMap.current) {
        const v = m.get(Number(p.time))
        if (v != null) ind.push({ label, value: v })
      }
      setHover({ anchor: el.current?.getBoundingClientRect() ?? null, x: p.point.x, y: p.point.y, bar: { ...bar, time: Number(p.time) }, stats: s ?? null, indicators: ind, volume: (bar as Bar).volume })
    })
    c.subscribeClick(() => {
      if (st.current.tool === "cursor") setSelected(null)
    })
    chart.current = c
    // keep the left edge where it is when the chart is resized (side panel or toolbars opened/closed),
    // so a day pinned at 09:15 stays pinned instead of sliding with the right edge
    let leftEdge: number | null = null
    let resizing = false
    c.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (r && !resizing) leftEdge = r.from
      if (r && r.from < 15 && !focusRef.current) olderRef.current?.()
    })
    let lastW = el.current.clientWidth
    const ro = new ResizeObserver(() => {
      const w = el.current?.clientWidth ?? lastW
      if (w === lastW || leftEdge == null) return (lastW = w)
      lastW = w
      const from = leftEdge
      resizing = true
      requestAnimationFrame(() => {
        const ts = c.timeScale()
        const n = ts.width() / ts.options().barSpacing
        ts.setVisibleLogicalRange({ from, to: from + n })
        resizing = false
      })
    })
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      c.remove()
      chart.current = null
      lines.current.clear()
      pls.current = []
      levelLines.current = []
    }
  }, [])

  // ---------- theme ----------
  React.useEffect(() => {
    const c = chart.current
    if (!c) return
    const fg = cssColor("--muted-foreground")
    const grid = cssColor("--border", 0.6)
    c.applyOptions({
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: fg, fontFamily: "Inter, system-ui, sans-serif", attributionLogo: false },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { vertLine: { labelBackgroundColor: cssColor("--primary") }, horzLine: { labelBackgroundColor: cssColor("--primary") } },
    })
    const up = cssColor("--profit"), dn = cssColor("--loss")
    candles.current?.applyOptions({ upColor: up, downColor: dn, wickUpColor: up, wickDownColor: dn })
    runHi.current?.applyOptions({ color: cssColor("--profit", 0.8) })
    runLo.current?.applyOptions({ color: cssColor("--loss", 0.8) })
  }, [resolvedTheme])

  const shadeData = React.useCallback(
    (bs: Bar[]) => {
      const col = cssColor("--session")
      return bs.map((b) => {
        const m = Math.floor((b.time % DAY) / 60)
        const inside = sess.some(([a, e]) => m >= a && m < e)
        return { time: b.time as UTCTimestamp, value: inside ? 1 : 0, color: inside ? col : "rgba(0,0,0,0)" }
      })
    },
    [sess],
  )

  // ---------- day levels (running high/low + previous day's levels) ----------
  const applyLevels = React.useCallback(() => {
    const bs = live.current
    const r = runningSeries(bs)
    runHi.current?.setData(levels.running ? r.hi : [])
    runLo.current?.setData(levels.running ? r.lo : [])
    const s = candles.current
    if (!s) return
    levelLines.current.forEach((p) => s.removePriceLine(p))
    levelLines.current = []
    const lv = dayLevels(bs, focus?.day)
    if (!lv) return
    const muted = cssColor("--muted-foreground")
    const add = (price: number | undefined, title: string, col = muted, style = LineStyle.Dashed) => {
      if (price == null) return
      levelLines.current.push(s.createPriceLine({ price, color: col, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }))
    }
    if (levels.prevDay) {
      add(lv.pdh, "PDH", cssColor("--profit", 0.7))
      add(lv.pdl, "PDL", cssColor("--loss", 0.7))
      add(lv.pdc, "PDC")
    }
    if (levels.open) add(lv.open, "Open", muted, LineStyle.Dotted)
  }, [levels, focus?.day])

  // ---------- bars ----------
  React.useEffect(() => {
    if (!candles.current) return
    // older candles prepended (scrolled to the left edge): keep looking at the same candles
    const prev = live.current
    const added = prev.length && bars.length > prev.length && bars.at(-1)!.time === prev.at(-1)!.time && bars[0].time < prev[0].time
      ? bars.findIndex((b) => b.time === prev[0].time)
      : -1
    const before = added > 0 ? chart.current?.timeScale().getVisibleLogicalRange() : null
    live.current = bars.slice()
    stats.current = dayStats(live.current)
    pad.current = futureSlots(bars, focus)
    candles.current.setData([
      ...bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })),
      ...pad.current.map((t) => ({ time: t as UTCTimestamp })),
    ])
    if (before) chart.current?.timeScale().setVisibleLogicalRange({ from: before.from + added, to: before.to + added })
    shade.current?.setData(sess.length ? shadeData(bars) : [])
    const up = cssColor("--profit", 0.35), dn = cssColor("--loss", 0.35)
    volume.current?.setData(
      studies.volume ? bars.filter((b) => b.volume).map((b) => ({ time: b.time as UTCTimestamp, value: b.volume!, color: b.close >= b.open ? up : dn })) : [],
    )
    profiles.current = studies.tpo ? buildProfiles(bars) : []
    fvgs.current = studies.fvg ? detectFvgs(bars) : []
    structure.current = studies.structure || studies.orderBlocks ? detectStructure(bars) : null
    checkRisk.current(live.current)
    applyLevels()
    setLegend(bars.at(-1) ?? null)
    // a new day (or candle size): open at its first candle, pinned to the left
    const key = focus ? `${focus.day}:${focus.step}` : ""
    const c = chart.current
    // only on candles loaded after the switch: right after a date or timeframe change the old candles are still
    // here for a moment (they can even hold the new day as history), and pinning on them would stick
    if (key !== waitKey.current) {
      waitKey.current = key
      staleBars.current = bars
    }
    const fresh = bars !== staleBars.current
    if (focus && c && bars.length && fresh && key !== pinned.current) {
      pinned.current = key
      const start = focus.day * DAY + OPEN_SEC
      const all = [...bars.map((b) => b.time), ...pad.current]
      const idx = all.findIndex((t) => t >= start)
      if (idx >= 0) {
        const width = el.current?.clientWidth ?? 1000
        const n = Math.max(30, Math.floor(width / spacingFor(focus.step)))
        c.timeScale().setVisibleLogicalRange({ from: idx - 1, to: idx - 1 + n })
      }
    }
  }, [bars, sess, shadeData, studies.volume, studies.tpo, studies.fvg, studies.structure, studies.orderBlocks, applyLevels, focus])

  // ---------- delta pane ----------
  React.useEffect(() => {
    const c = chart.current
    if (!c) return
    if (!studies.delta) {
      if (deltaHist.current) c.removeSeries(deltaHist.current)
      if (deltaCum.current) c.removeSeries(deltaCum.current)
      deltaHist.current = deltaCum.current = null
      return
    }
    if (!deltaHist.current) {
      deltaHist.current = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, title: "Δ" }, 1)
      deltaCum.current = c.addSeries(LineSeries, { priceScaleId: "cum", lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: "Σ day", crosshairMarkerVisible: false }, 1)
      c.panes()[1]?.setHeight(110)
    }
    const { hist, cum } = deltaSeries(live.current)
    const up = cssColor("--profit", 0.6), dn = cssColor("--loss", 0.6)
    deltaHist.current.setData(hist.map((h) => ({ ...h, color: h.value >= 0 ? up : dn })))
    deltaCum.current?.applyOptions({ color: cssColor("--buy") })
    deltaCum.current?.setData(cum)
  }, [studies.delta, bars, resolvedTheme])

  // ---------- overlays ----------
  React.useEffect(() => {
    const c = chart.current
    if (!c) return
    const keep = new Set(overlays.map((o) => o.key))
    for (const [k, s] of lines.current) {
      if (!keep.has(k)) {
        c.removeSeries(s)
        lines.current.delete(k)
      }
    }
    overlayMap.current = new Map()
    overlays.forEach((o, i) => {
      let s = lines.current.get(o.key)
      if (!s) {
        s = c.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        lines.current.set(o.key, s)
      }
      s.applyOptions({ color: cssColor(o.color || OVERLAY_COLORS[i % OVERLAY_COLORS.length], 0.9), lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid })
      s.setData(o.data.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })))
      overlayMap.current.set(o.label, new Map(o.data.map((p) => [p.time, p.value])))
    })
  }, [overlays, resolvedTheme])

  // ---------- markers ----------
  React.useEffect(() => {
    if (!markerApi.current) return
    const buy = cssColor("--buy"), sell = cssColor("--sell"), win = cssColor("--profit"), loss = cssColor("--loss")
    const ms: SeriesMarker<Time>[] = markers.map((m) => ({
      time: m.time as UTCTimestamp,
      position: m.position,
      shape: m.shape,
      color: m.kind === "entry" ? (m.shape === "arrowUp" ? buy : sell) : m.win ? win : loss,
      text: m.text,
      size: m.kind === "entry" ? 1.4 : 1,
    }))
    markerApi.current.setMarkers(ms)
  }, [markers, resolvedTheme])

  // ---------- position / order price lines ----------
  React.useEffect(() => {
    const s = candles.current
    if (!s) return
    pls.current.forEach((p) => s.removePriceLine(p))
    pls.current = priceLines.map((p) =>
      s.createPriceLine({
        price: p.price,
        color: cssColor(p.color === "muted" ? "--muted-foreground" : `--${p.color}`),
        lineWidth: 1,
        lineStyle: p.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        title: p.title,
      }),
    )
  }, [priceLines, resolvedTheme])

  // ---------- imperative handle for live replay updates ----------
  React.useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      update: (bar: Bar) => {
        const bs = live.current
        if (bs.length && bs[bs.length - 1].time === bar.time) bs[bs.length - 1] = bar
        else bs.push(bar)
        // the day's empty future slots are already on the axis: fill the slot in place
        const slotted = pad.current.length > 0 && bar.time < pad.current[pad.current.length - 1]
        if (pad.current.length && pad.current[0] <= bar.time) pad.current = pad.current.filter((t) => t > bar.time)
        candles.current?.update({ ...bar, time: bar.time as UTCTimestamp }, slotted)
        if (sess.length) shade.current?.update(shadeData([bar])[0])
        const s = dayStats(bs.slice(-400))
        const cur = s.get(bar.time)
        if (cur) {
          stats.current.set(bar.time, { ...cur, idx: bs.length - 1 })
          if (levels.running) {
            runHi.current?.update({ time: bar.time as UTCTimestamp, value: cur.dayHigh })
            runLo.current?.update({ time: bar.time as UTCTimestamp, value: cur.dayLow })
          }
        }
        if (deltaHist.current) {
          const today = bs.filter((x) => Math.floor(x.time / DAY) === Math.floor(bar.time / DAY))
          const { hist, cum } = deltaSeries(bs.slice(-(today.length + 1)))
          const h = hist.at(-1), cu = cum.at(-1)
          if (h) deltaHist.current.update({ ...h, color: cssColor(h.value >= 0 ? "--profit" : "--loss", 0.6) })
          if (cu) deltaCum.current?.update(cu)
        }
        if (st.current.studies.tpo) profiles.current = buildProfiles(bs)
        if (st.current.studies.fvg) fvgs.current = detectFvgs(bs)
        if (st.current.studies.structure || st.current.studies.orderBlocks) structure.current = detectStructure(bs)
        checkRisk.current(bs)
        setLegend(bar)
      },
      fit: () => chart.current?.timeScale().fitContent(),
      scrollToTime: (t: number) => {
        chart.current?.timeScale().setVisibleRange({ from: (t - 3600 * 3) as UTCTimestamp, to: (t + 3600 * 3) as UTCTimestamp })
      },
    }
  }, [handleRef, sess, shadeData, levels.running])

  // ---------- drawing layer: render loop ----------
  React.useEffect(() => {
    if (!tools) return
    let raf = 0
    let last = ""
    const colors = new Map<string, string>()
    const col = (v: string) => {
      if (!colors.has(v)) colors.set(v, cssColor(v))
      return colors.get(v)!
    }
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const c = chart.current, s = candles.current, svg = svgRef.current, box = el.current
      if (!c || !s || !svg || !box) return
      const right = c.priceScale("right").width()
      const paneH = c.panes()[0]?.getHeight() ?? box.clientHeight - c.timeScale().height()
      const bottom = box.clientHeight - paneH
      const w = box.clientWidth - right
      const h = paneH
      setInset((cur) => (cur.right === right && cur.bottom === bottom ? cur : { right, bottom }))
      const m = new Mapper(c, s, [...live.current.map((b) => b.time), ...pad.current])
      const list = st.current.hidden ? [] : [...drawings.current, ...(draft.current ? [draft.current] : [])]
      let markup = ""
      if (st.current.studies.tpo && profiles.current.length) {
        markup += renderProfiles(
          profiles.current,
          (t) => m.timeToX(t),
          (p) => s.priceToCoordinate(p),
          w,
          { fill: col("--muted-foreground"), poc: col("--sell"), va: col("--buy"), ib: col("--chart-3"), text: col("--muted-foreground"), bg: col("--background") },
        )
      }
      if (st.current.studies.fvg && fvgs.current.length) {
        // current day = the day of the latest bar (the replay day during a replay)
        const lastDay = focusRef.current?.day ?? Math.floor((live.current.at(-1)?.time ?? 0) / DAY)
        const shown = st.current.studies.fvgAllDays ? fvgs.current : fvgs.current.filter((g) => Math.floor(g.start / DAY) === lastDay)
        markup += renderFvgs(
          shown,
          (t) => m.timeToX(t),
          (p) => s.priceToCoordinate(p),
          w,
          { hideFilled: st.current.studies.fvgHideFilled, bull: col("--profit"), bear: col("--loss"), bg: col("--background") },
        )
      }
      const sm = st.current.studies
      if ((sm.structure || sm.orderBlocks) && structure.current) {
        const lastDay = focusRef.current?.day ?? Math.floor((live.current.at(-1)?.time ?? 0) / DAY)
        markup += renderStructure(
          structure.current,
          (t) => m.timeToX(t),
          (p) => s.priceToCoordinate(p),
          w,
          {
            bos: sm.structure && sm.bos, choch: sm.structure && sm.choch, swings: sm.structure && sm.swingLabels,
            blocks: sm.orderBlocks, hideBroken: sm.obHideBroken,
            bull: col("--profit"), bear: col("--loss"), choch_: col("--choch"), muted: col("--muted-foreground"), bg: col("--background"),
          },
          sm.smcAllDays ? -Infinity : lastDay * DAY,
        )
      }
      if (layersRef.current) {
        markup += layersRef.current({
          bars: live.current,
          toX: (t) => m.timeToX(t),
          toY: (p) => s.priceToCoordinate(p),
          w,
          h,
          col,
          day: focusRef.current?.day,
        })
      }
      markup += list.map((d) => renderDrawing(d, m, w, h, col, d.id === st.current.selected, { lotSize, bars: live.current })).join("")
      if (st.current.cut && cutX.current != null) {
        const x = cutX.current
        markup += `<rect x="${x}" y="0" width="${Math.max(0, w - x)}" height="${h}" fill="${col("--background")}" fill-opacity="0.65"/>` +
          `<line x1="${x}" x2="${x}" y1="0" y2="${h}" stroke="${col("--sell")}" stroke-width="2"/>` +
          `<text x="${x + 6}" y="16" font-size="11" fill="${col("--sell")}" font-family="Inter, system-ui">Replay from here</text>`
      }
      const sig = `${w}x${h}|${markup}`
      if (sig !== last) {
        last = sig
        svg.setAttribute("width", String(Math.max(0, w)))
        svg.setAttribute("height", String(Math.max(0, h)))
        svg.innerHTML = markup
      }
    }
    frame()
    const reset = () => colors.clear()
    return () => {
      cancelAnimationFrame(raf)
      reset()
    }
  }, [tools, lotSize, resolvedTheme])

  const mapper = () => (chart.current && candles.current ? new Mapper(chart.current, candles.current, live.current.map((b) => b.time)) : null)
  const local = (e: React.PointerEvent | PointerEvent) => {
    const r = el.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const pointAt = (x: number, y: number) => mapper()?.fromPx(x, y, st.current.magnet ? live.current : null) ?? null

  // ---------- creating drawings ----------
  const finishDraft = () => {
    if (!draft.current) return
    if (RISK_TOOLS.includes(draft.current.type) && draft.current.points.length === 2) {
      const { target } = riskLevels(draft.current)
      draft.current.points.push({ time: draft.current.points[0].time, price: Math.round(target * 100) / 100 })
    }
    drawings.current.push(draft.current)
    if (RISK_TOOLS.includes(draft.current.type)) riskState.current.set(draft.current.id, riskStatus(draft.current, live.current).state)
    setSelected(draft.current.id)
    draft.current = null
    setTool("cursor")
    save()
  }

  const onCaptureDown = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    if (st.current.cut) {
      const snapped = mapper()?.fromPx(x, y, live.current)
      setCut(false)
      cutX.current = null
      if (snapped && onCut) onCut(snapped.time)
      return
    }
    const p = pointAt(x, y)
    if (!p) return
    const t = st.current.tool
    if (t === "cursor") return
    if (t === "text") {
      setTextAt({ x, y, point: p })
      return
    }
    if (ONE_CLICK.includes(t)) {
      const d: Drawing = { id: crypto.randomUUID(), type: t as Drawing["type"], points: [p], color: st.current.color }
      drawings.current.push(d)
      setSelected(d.id)
      setTool("cursor")
      save()
      return
    }
    if (draft.current) {
      draft.current.points[1] = p
      return finishDraft()
    }
    draft.current = { id: crypto.randomUUID(), type: t as Drawing["type"], points: [p, p], color: st.current.color }
    downAt.current = { x, y }
  }
  const onCaptureMove = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    if (st.current.cut) {
      cutX.current = x
      return
    }
    if (!draft.current) return
    const p = pointAt(x, y)
    if (p) draft.current.points[1] = p
  }
  const onCaptureUp = (e: React.PointerEvent) => {
    const d = downAt.current
    if (!draft.current || !d) return
    const { x, y } = local(e)
    if (Math.hypot(x - d.x, y - d.y) > 6) finishDraft() // drag-to-draw; otherwise wait for a second click
    downAt.current = null
  }

  // ---------- selecting / moving drawings ----------
  const onSvgDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const target = e.target as SVGElement
    const layer = target.getAttribute("data-layer")
    if (layer) {
      e.stopPropagation()
      layerClick.current?.(layer)
      return
    }
    const id = target.getAttribute("data-id")
    if (!id) return
    e.stopPropagation()
    setSelected(id)
    if (st.current.locked) return
    const d = drawings.current.find((x) => x.id === id)
    const { x, y } = local(e)
    const p = mapper()?.fromPx(x, y, null)
    if (!d || !p) return
    drag.current = { id, part: target.getAttribute("data-part") || "body", start: p, orig: d.points.map((q) => ({ ...q })) }
    const move = (ev: PointerEvent) => {
      const g = drag.current
      const m = mapper()
      if (!g || !m) return
      const { x: mx, y: my } = local(ev)
      const d2 = drawings.current.find((q) => q.id === g.id)
      if (!d2) return
      if (g.part === "body") {
        const now = m.fromPx(mx, my, null)
        if (!now) return
        const dl = m.timeToLogical(now.time) - m.timeToLogical(g.start.time)
        const dp = now.price - g.start.price
        d2.points = g.orig.map((q) => ({ time: Math.round(m.logicalToTime(m.timeToLogical(q.time) + dl)), price: Math.round((q.price + dp) * 100) / 100 }))
      } else {
        const np = m.fromPx(mx, my, st.current.magnet ? live.current : null)
        if (np) d2.points[Number(g.part)] = np
      }
    }
    const up = () => {
      drag.current = null
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      save()
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const removeSelected = React.useCallback(() => {
    if (!st.current.selected) return
    const i = drawings.current.findIndex((d) => d.id === st.current.selected)
    if (i >= 0) drawings.current.splice(i, 1)
    setSelected(null)
    save()
  }, [save])

  React.useEffect(() => {
    if (!tools) return
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return
      if (e.key === "Escape") {
        draft.current = null
        setTool("cursor")
        setSelected(null)
        setCut(false)
      }
      if ((e.key === "Delete" || e.key === "Backspace") && st.current.selected) {
        e.preventDefault()
        removeSelected()
      }
    }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [tools, removeSelected])

  // colour picked while a drawing is selected recolours it
  const pickColor = (c: string) => {
    setColor(c)
    const d = drawings.current.find((x) => x.id === st.current.selected)
    if (d) {
      d.color = c
      save()
    }
  }

  const screenshot = async () => {
    const c = chart.current
    if (!c) return
    const canvas = c.takeScreenshot()
    const svg = svgRef.current
    if (svg && svg.innerHTML) {
      const xml = new XMLSerializer().serializeToString(svg).replaceAll("var(--background)", cssColor("--background"))
      const img = new Image()
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
      await img.decode().catch(() => {})
      canvas.getContext("2d")?.drawImage(img, 0, 0)
    }
    const a = document.createElement("a")
    a.href = canvas.toDataURL("image/png")
    a.download = `nifty-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`
    a.click()
  }

  const chg = legend ? legend.close - legend.open : 0
  const drawing = tools && (tool !== "cursor" || cut)

  return (
    <div ref={wrap} className={cn("flex h-full w-full", className)}>
      {tools && (
        <ChartToolbar
          tool={tool}
          onTool={(t) => {
            draft.current = null
            setTool(t)
          }}
          magnet={magnet}
          onMagnet={setMagnet}
          locked={locked}
          onLocked={setLocked}
          hidden={hidden}
          onHidden={setHidden}
          color={color}
          onColor={pickColor}
          hasSelection={!!selected}
          count={count}
          onDelete={removeSelected}
          onClear={() => {
            drawings.current.splice(0)
            setSelected(null)
            save()
          }}
          cut={cut}
          onCut={onCut && !onCutting ? (v) => {
            setCut(v)
            cutX.current = null
            if (v) setTool("cursor")
          } : undefined}
          onFit={() => chart.current?.timeScale().fitContent()}
          onScreenshot={screenshot}
        />
      )}
      <div className="relative min-w-0 flex-1">
        <div ref={el} className="absolute inset-0" />
        {tools && (
          <svg
            ref={svgRef}
            className="pointer-events-none absolute top-0 left-0 z-[2] overflow-hidden"
            onPointerDown={onSvgDown}
          />
        )}
        {drawing && (
          <div
            className={cn("absolute top-0 left-0 z-[3]", cut ? "cursor-col-resize" : "cursor-crosshair")}
            onPointerLeave={() => (cutX.current = null)}
            style={inset}
            onPointerDown={onCaptureDown}
            onPointerMove={onCaptureMove}
            onPointerUp={onCaptureUp}
          />
        )}
        {textAt && (
          <Input
            autoFocus
            className="absolute z-[4] h-7 w-48"
            style={{ left: textAt.x, top: textAt.y - 14 }}
            placeholder="Note, then Enter"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = (e.target as HTMLInputElement).value.trim()
                if (v) {
                  const d: Drawing = { id: crypto.randomUUID(), type: "text", points: [textAt.point], color, text: v }
                  drawings.current.push(d)
                  setSelected(d.id)
                  save()
                }
                setTextAt(null)
                setTool("cursor")
              }
              if (e.key === "Escape") setTextAt(null)
            }}
            onBlur={() => setTextAt(null)}
          />
        )}
        {legend && view.legend && (
          <div className="num pointer-events-none absolute top-2 left-3 z-[1] flex flex-wrap gap-x-3 text-xs">
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k} className="text-muted-foreground">
                {k[0].toUpperCase()} <span className={chg >= 0 ? "text-profit" : "text-loss"}>{fmtPrice(legend[k])}</span>
              </span>
            ))}
            {overlays.length > 0 && <span className="text-muted-foreground">{overlays.map((o) => o.label).join(" · ")}</span>}
          </div>
        )}
        {hover && !drawing && candleCard && <HoverCard info={hover} anchor={hover.anchor} />}
      </div>
    </div>
  )
}
