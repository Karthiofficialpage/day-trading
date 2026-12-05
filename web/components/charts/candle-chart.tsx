"use client"

import * as React from "react"
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts"
import { useTheme } from "next-themes"

import type { Bar, LinePoint, Marker } from "@/lib/api"
import { price as fmtPrice } from "@/lib/format"
import { cn } from "@/lib/utils"

export type Overlay = { key: string; label: string; data: LinePoint[]; color?: string; dashed?: boolean }
export type PriceLineSpec = { price: number; color: "buy" | "sell" | "profit" | "loss" | "muted"; title: string; dashed?: boolean }
export type ChartHandle = { update: (bar: Bar) => void; fit: () => void; scrollToTime: (t: number) => void }

const OVERLAY_COLORS = ["--chart-1", "--chart-2", "--chart-4", "--chart-5", "--chart-3"]

/** Resolve a CSS colour variable (oklch etc.) to rgba() that the canvas chart understands. */
function cssColor(name: string, alpha?: number): string {
  if (typeof window === "undefined") return "#888"
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || name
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

export function CandleChart({
  bars,
  overlays = [],
  markers = [],
  priceLines = [],
  sessions,
  className,
  handleRef,
  showVolume = false,
}: {
  bars: Bar[]
  overlays?: Overlay[]
  markers?: Marker[]
  priceLines?: PriceLineSpec[]
  sessions?: string
  className?: string
  handleRef?: React.RefObject<ChartHandle | null>
  showVolume?: boolean
}) {
  const el = React.useRef<HTMLDivElement>(null)
  const chart = React.useRef<IChartApi | null>(null)
  const candles = React.useRef<ISeriesApi<"Candlestick"> | null>(null)
  const shade = React.useRef<ISeriesApi<"Histogram"> | null>(null)
  const volume = React.useRef<ISeriesApi<"Histogram"> | null>(null)
  const lines = React.useRef<Map<string, ISeriesApi<"Line">>>(new Map())
  const markerApi = React.useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const pls = React.useRef<IPriceLine[]>([])
  const lastBar = React.useRef<Bar | null>(null)
  const { resolvedTheme } = useTheme()
  const [legend, setLegend] = React.useState<Bar | null>(null)

  const sess = React.useMemo(() => sessionRanges(sessions), [sessions])

  // create once
  React.useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 6, borderVisible: false },
      rightPriceScale: { borderVisible: false },
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
    })
    shade.current = c.addSeries(HistogramSeries, {
      priceScaleId: "sessions", lastValueVisible: false, priceLineVisible: false, base: 0,
    })
    c.priceScale("sessions").applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false })
    volume.current = c.addSeries(HistogramSeries, {
      priceScaleId: "volume", lastValueVisible: false, priceLineVisible: false, priceFormat: { type: "volume" },
    })
    c.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false })
    candles.current = c.addSeries(CandlestickSeries, { borderVisible: false })
    markerApi.current = createSeriesMarkers(candles.current, [])
    c.subscribeCrosshairMove((p) => {
      const d = p.seriesData.get(candles.current!) as Bar | undefined
      setLegend(d && "open" in d ? (d as Bar) : lastBar.current)
    })
    chart.current = c
    return () => {
      c.remove()
      chart.current = null
      lines.current.clear()
      pls.current = []
    }
  }, [])

  // theme
  React.useEffect(() => {
    const c = chart.current
    if (!c) return
    const fg = cssColor("--muted-foreground")
    const grid = cssColor("--border", 0.6)
    c.applyOptions({
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: fg, fontFamily: "var(--font-inter), system-ui", attributionLogo: true },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { vertLine: { labelBackgroundColor: cssColor("--primary") }, horzLine: { labelBackgroundColor: cssColor("--primary") } },
    })
    const up = cssColor("--profit"), dn = cssColor("--loss")
    candles.current?.applyOptions({ upColor: up, downColor: dn, wickUpColor: up, wickDownColor: dn })
  }, [resolvedTheme])

  const shadeData = React.useCallback(
    (bs: Bar[]) => {
      const col = cssColor("--session")
      return bs.map((b) => {
        const m = Math.floor((b.time % 86400) / 60)
        const inside = sess.some(([a, e]) => m >= a && m < e)
        return { time: b.time as UTCTimestamp, value: inside ? 1 : 0, color: inside ? col : "rgba(0,0,0,0)" }
      })
    },
    [sess],
  )

  // bars
  React.useEffect(() => {
    if (!candles.current) return
    candles.current.setData(bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })))
    shade.current?.setData(sess.length ? shadeData(bars) : [])
    const up = cssColor("--profit", 0.35), dn = cssColor("--loss", 0.35)
    volume.current?.setData(
      showVolume ? bars.filter((b) => b.volume).map((b) => ({ time: b.time as UTCTimestamp, value: b.volume!, color: b.close >= b.open ? up : dn })) : [],
    )
    lastBar.current = bars.at(-1) ?? null
    setLegend(lastBar.current)
  }, [bars, sess, shadeData, showVolume])

  // overlays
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
    overlays.forEach((o, i) => {
      let s = lines.current.get(o.key)
      if (!s) {
        s = c.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        lines.current.set(o.key, s)
      }
      s.applyOptions({ color: cssColor(o.color || OVERLAY_COLORS[i % OVERLAY_COLORS.length]), lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid })
      s.setData(o.data.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })))
    })
  }, [overlays, resolvedTheme])

  // markers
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

  // price lines (positions / pending orders)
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

  // imperative handle for live replay updates
  React.useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      update: (bar: Bar) => {
        candles.current?.update({ ...bar, time: bar.time as UTCTimestamp })
        if (sess.length) {
          const [d] = shadeData([bar])
          shade.current?.update(d)
        }
        lastBar.current = bar
        setLegend(bar)
      },
      fit: () => chart.current?.timeScale().fitContent(),
      scrollToTime: (t: number) => {
        const ts = chart.current?.timeScale()
        if (!ts) return
        ts.setVisibleRange({ from: (t - 3600 * 3) as UTCTimestamp, to: (t + 3600 * 3) as UTCTimestamp })
      },
    }
  }, [handleRef, sess, shadeData])

  const chg = legend ? legend.close - legend.open : 0
  return (
    <div className={cn("relative h-full w-full", className)}>
      <div ref={el} className="absolute inset-0" />
      {legend && (
        <div className="num pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap gap-x-3 text-xs">
          {(["open", "high", "low", "close"] as const).map((k) => (
            <span key={k} className="text-muted-foreground">
              {k[0].toUpperCase()} <span className={chg >= 0 ? "text-profit" : "text-loss"}>{fmtPrice(legend[k])}</span>
            </span>
          ))}
          {overlays.length > 0 && (
            <span className="text-muted-foreground">{overlays.map((o) => o.label).join(" · ")}</span>
          )}
        </div>
      )}
    </div>
  )
}
