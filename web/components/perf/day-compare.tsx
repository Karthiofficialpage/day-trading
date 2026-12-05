"use client"

import * as React from "react"
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts"

import { TableFrame } from "@/components/perf/kpi"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fmtDate, price } from "@/lib/format"
import { cn } from "@/lib/utils"

export type DaySummary = {
  date: string; open: number; high: number; low: number; close: number; prev_close: number | null
  change: number | null; change_pct: number | null; gap: number | null; range: number; range_pct: number
  range_vs_avg: number | null; high_time: string; low_time: string; bars: number; last_time: string
  path: { m: number; pct: number; hi: number; lo: number }[]
}

const tone = (v: number | null | undefined) => (v == null || v === 0 ? "text-muted-foreground" : v > 0 ? "text-profit" : "text-loss")
const signed = (v: number | null | undefined, d = 2) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}`)
const hhmm = (m: number) => `${String(Math.floor((m + 555) / 60)).padStart(2, "0")}:${String((m + 555) % 60).padStart(2, "0")}`
const PALETTE = ["var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--sell)", "var(--profit)", "var(--chart-5)"]

/** Today (last row, possibly still running) compared with the previous sessions. */
export function DayCompare({ days, live = false, className }: { days: DaySummary[]; live?: boolean; className?: string }) {
  const [show, setShow] = React.useState("5")
  const n = Number(show)
  const list = days.slice(-n - 1)
  const today = list.at(-1)
  const keys = list.map((d) => d.date)

  const byM = new Map<number, Record<string, number>>()
  for (const d of list) for (const p of d.path) {
    const row = byM.get(p.m) ?? { m: p.m }
    row[d.date] = p.pct
    byM.set(p.m, row)
  }
  const series = [...byM.values()].sort((a, b) => a.m - b.m)

  const config = Object.fromEntries(
    keys.map((k, i) => [k, { label: i === keys.length - 1 ? `${fmtDate(k, { day: "numeric", month: "short" })}${live ? " (live)" : ""}` : fmtDate(k, { day: "numeric", month: "short" }), color: i === keys.length - 1 ? "var(--buy)" : PALETTE[i % PALETTE.length] }]),
  ) satisfies ChartConfig

  if (!today) return null
  const prev = list.at(-2)
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Compare days</CardTitle>
        <CardDescription>
          {fmtDate(today.date, { weekday: "short", day: "numeric", month: "short" })}
          {live ? ` up to ${today.last_time}` : ""} against the previous {list.length - 1} sessions
        </CardDescription>
        <CardAction>
          <ToggleGroup type="single" variant="outline" size="sm" value={show} onValueChange={(v) => v && setShow(v)}>
            <ToggleGroupItem value="3">3D</ToggleGroupItem>
            <ToggleGroupItem value="5">5D</ToggleGroupItem>
            <ToggleGroupItem value="10">10D</ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4 2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <TableFrame>
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead><TableHead className="text-right">Open</TableHead><TableHead className="text-right">Gap</TableHead>
                <TableHead className="text-right">High</TableHead><TableHead className="text-right">Low</TableHead>
                <TableHead className="text-right">Close</TableHead><TableHead className="text-right">Chg %</TableHead>
                <TableHead className="text-right">Range</TableHead><TableHead className="text-right">vs avg</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.slice().reverse().map((d, i) => (
                <TableRow key={d.date} className={cn(i === 0 && "bg-muted/50 font-medium")}>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      {fmtDate(d.date, { weekday: "short", day: "numeric", month: "short" })}
                      {i === 0 && live && <Badge variant="secondary">Live</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">{price(d.open)}</TableCell>
                  <TableCell className={cn("text-right", tone(d.gap))}>{signed(d.gap)}</TableCell>
                  <TableCell className="text-right"><span className="text-profit">{price(d.high)}</span> <span className="text-muted-foreground">{d.high_time}</span></TableCell>
                  <TableCell className="text-right"><span className="text-loss">{price(d.low)}</span> <span className="text-muted-foreground">{d.low_time}</span></TableCell>
                  <TableCell className="text-right">{price(d.close)}</TableCell>
                  <TableCell className={cn("text-right", tone(d.change_pct))}>{signed(d.change_pct)}%</TableCell>
                  <TableCell className="text-right">{d.range.toFixed(1)}</TableCell>
                  <TableCell className={cn("text-right", d.range_vs_avg != null && d.range_vs_avg > 1.2 ? "text-sell" : "text-muted-foreground")}>{d.range_vs_avg != null ? `${d.range_vs_avg.toFixed(2)}×` : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
        <div className="flex flex-col gap-2">
          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {prev && (
              <>
                <span>High vs prev: <span className={cn("num font-medium", tone(today.high - prev.high))}>{signed(today.high - prev.high)}</span></span>
                <span>Low vs prev: <span className={cn("num font-medium", tone(today.low - prev.low))}>{signed(today.low - prev.low)}</span></span>
                <span>Range vs prev: <span className="num text-foreground font-medium">{(today.range / prev.range).toFixed(2)}×</span></span>
                <span>{today.close > prev.high ? "Above prev high" : today.close < prev.low ? "Below prev low" : "Inside prev range"}</span>
              </>
            )}
          </div>
          <ChartContainer config={config} className="aspect-auto h-[240px] w-full">
            <LineChart data={series} margin={{ left: 0, right: 8, top: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="m" type="number" domain={[0, 375]} ticks={[0, 60, 120, 180, 240, 300, 360]} tickFormatter={hhmm} tickLine={false} axisLine={false} />
              <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v) => `${v}%`} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => hhmm(Number(p?.[0]?.payload?.m ?? 0))} formatter={(v, name) => <span className="num">{config[String(name)]?.label}: {signed(Number(v))}%</span>} />} />
              <ChartLegend content={<ChartLegendContent />} />
              {keys.map((k, i) => (
                <Line key={k} dataKey={k} type="monotone" dot={false} isAnimationActive={false} connectNulls
                  stroke={`var(--color-${k})`} strokeWidth={i === keys.length - 1 ? 2.5 : 1.25} strokeOpacity={i === keys.length - 1 ? 1 : 0.55} />
              ))}
            </LineChart>
          </ChartContainer>
          <p className="text-muted-foreground text-xs">Each line is a session&apos;s move from its own open, minute by minute.</p>
        </div>
      </CardContent>
    </Card>
  )
}
