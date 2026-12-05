"use client"

import * as React from "react"

import type { Bar } from "@/lib/api"
import { price } from "@/lib/format"
import { cn } from "@/lib/utils"

export type HoverInfo = {
  anchor: DOMRect | null
  x: number
  y: number
  bar: Bar
  volume?: number
  stats: { dayOpen: number; dayHigh: number; dayLow: number; prevClose: number | null; prevDayClose: number | null } | null
  indicators: { label: string; value: number }[]
}

const signed = (v: number, d = 2) => `${v > 0 ? "+" : ""}${v.toFixed(d)}`
const tone = (v: number) => (v > 0 ? "text-profit" : v < 0 ? "text-loss" : "text-muted-foreground")

function Row({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <>
      <span className="text-muted-foreground">{k}</span>
      <span className={cn("num text-right font-medium", className)}>{v}</span>
    </>
  )
}

/** Floating details for the candle under the cursor. */
export function HoverCard({ info, anchor }: { info: HoverInfo; anchor: DOMRect | null }) {
  const { bar: b, stats: s } = info
  const d = new Date(b.time * 1000)
  const when = `${d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
  const chg = s?.prevClose != null ? b.close - s.prevClose : b.close - b.open
  const range = b.high - b.low
  const body = Math.abs(b.close - b.open)
  const kind = range && body / range < 0.1 ? "Doji" : b.close >= b.open ? "Bullish" : "Bearish"
  const fromOpen = s ? b.close - s.dayOpen : 0
  const vsPrevDay = s?.prevDayClose != null ? ((b.close - s.prevDayClose) / s.prevDayClose) * 100 : null
  const pos = s && s.dayHigh > s.dayLow ? ((b.close - s.dayLow) / (s.dayHigh - s.dayLow)) * 100 : null

  const ref = React.useRef<HTMLDivElement>(null)
  const [h, setH] = React.useState(300)
  React.useLayoutEffect(() => {
    const next = ref.current?.offsetHeight
    if (next && next !== h) setH(next)
  }, [info, h])
  // fixed to the viewport so it is never clipped by a short chart panel
  const W = 248, pad = 16
  const ax = anchor?.left ?? 0, ay = anchor?.top ?? 0
  const vw = typeof window === "undefined" ? 1600 : window.innerWidth
  const vh = typeof window === "undefined" ? 900 : window.innerHeight
  const cx = ax + info.x, cy = ay + info.y
  const left = cx + pad + W > vw - 8 ? cx - pad - W : cx + pad
  const top = Math.max(8, Math.min(cy - 40, vh - h - 8))

  return (
    <div
      ref={ref}
      className="bg-popover text-popover-foreground pointer-events-none fixed z-50 flex w-[248px] flex-col gap-2 rounded-lg border p-3 text-xs shadow-md"
      style={{ left: Math.max(8, left), top }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{when}</span>
        <span className={cn("rounded-sm px-1.5 py-0.5 text-[10px] font-medium", kind === "Bullish" ? "bg-profit-muted text-profit" : kind === "Bearish" ? "bg-loss-muted text-loss" : "bg-muted")}>{kind}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        <Row k="Open" v={price(b.open)} />
        <Row k="High" v={price(b.high)} />
        <Row k="Low" v={price(b.low)} />
        <Row k="Close" v={price(b.close)} className={tone(b.close - b.open)} />
        <Row k="Change" v={`${signed(chg)} (${signed(s?.prevClose ? (chg / s.prevClose) * 100 : 0)}%)`} className={tone(chg)} />
        <Row k="Range" v={`${range.toFixed(2)} pts`} />
        <Row k="Body" v={`${body.toFixed(2)} (${range ? Math.round((body / range) * 100) : 0}%)`} />
        {!!info.volume && <Row k="Volume" v={info.volume.toLocaleString("en-IN")} />}
      </div>
      {s && (
        <>
          <div className="bg-border h-px" />
          <div className="text-muted-foreground font-medium">Day so far</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Row k="Day open" v={price(s.dayOpen)} />
            <Row k="From open" v={signed(fromOpen)} className={tone(fromOpen)} />
            <Row k="Day high" v={price(s.dayHigh)} className="text-profit" />
            <Row k="Day low" v={price(s.dayLow)} className="text-loss" />
            <Row k="Day range" v={`${(s.dayHigh - s.dayLow).toFixed(2)} pts`} />
            {vsPrevDay != null && <Row k="vs prev close" v={`${signed(vsPrevDay)}%`} className={tone(vsPrevDay)} />}
          </div>
          {pos != null && (
            <div className="flex flex-col gap-1">
              <div className="text-muted-foreground flex justify-between"><span>Day low</span><span>close in range</span><span>Day high</span></div>
              <div className="bg-muted relative h-1.5 rounded-full">
                <div className="bg-primary absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${pos}%` }} />
              </div>
            </div>
          )}
        </>
      )}
      {info.indicators.length > 0 && (
        <>
          <div className="bg-border h-px" />
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {info.indicators.map((i) => (
              <Row key={i.label} k={i.label} v={price(i.value)} className={tone(b.close - i.value)} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
