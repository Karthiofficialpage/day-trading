"use client"

import * as React from "react"
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts"

import { Kpi, KpiGrid, trendOf } from "@/components/perf/kpi"
import { addDays, aggregate, type DayStat } from "@/components/perf/utils"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { api } from "@/lib/api"
import { fmtDate, inr, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

const SESSION_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-4)", "var(--chart-5)"]

export function WeekView({
  runId, monday, days, sessions, onOpenDay,
}: { runId: string; monday: string; days: Map<string, DayStat>; sessions: string[]; onOpenDay: (d: string) => void }) {
  const dates = [0, 1, 2, 3, 4].map((i) => addDays(monday, i))
  const [sparks, setSparks] = React.useState<Record<string, number[]>>({})
  React.useEffect(() => {
    api<Record<string, number[]>>(`/runs/${runId}/intraday?start=${dates[0]}&end=${dates[4]}`).then(setSparks).catch(() => setSparks({}))
  }, [runId, monday]) // eslint-disable-line react-hooks/exhaustive-deps

  const stats = dates.map((d) => days.get(d))
  const a = aggregate(stats.filter(Boolean) as DayStat[])
  const barData = dates.map((d) => {
    const s = days.get(d)
    const row: Record<string, string | number> = { day: fmtDate(d, { weekday: "short", day: "numeric" }) }
    for (const k of sessions) row[k] = s?.byS[k] ?? 0
    return row
  })
  const config = Object.fromEntries(sessions.map((k, i) => [k, { label: k === "S1" ? "Session 1" : k === "S2" ? "Session 2" : k, color: SESSION_COLORS[i % 4] }])) satisfies ChartConfig

  return (
    <div className="space-y-4">
      <KpiGrid className="xl:grid-cols-4">
        <Kpi label="Week net P&L" value={signedInr(a.net)} valueClass={pnlClass(a.net)} trend={trendOf(a.net, signedInr(a.net, 0))} sub={`${fmtDate(dates[0], { day: "numeric", month: "short" })} – ${fmtDate(dates[4], { day: "numeric", month: "short", year: "numeric" })}`} />
        <Kpi label="Trades" value={a.trades} sub={a.trades ? `${Math.round((a.wins / a.trades) * 100)}% win rate` : "—"} />
        <Kpi label="Green / red days" value={`${a.green} / ${a.red}`} sub={`of ${a.days} trading days`} />
        <Kpi label="Charges" value={inr(a.charges)} sub={`gross ${signedInr(a.gross)}`} />
      </KpiGrid>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
        {dates.map((d) => {
          const s = days.get(d)
          const sp = (sparks[d] ?? []).map((v, i) => ({ i, v }))
          const n = s?.net ?? 0
          return (
            <Card key={d} onClick={() => s && onOpenDay(d)} className={cn("gap-1 py-4 transition-colors", s ? "hover:border-ring cursor-pointer" : "opacity-60")}>
              <CardHeader>
                <CardDescription>{fmtDate(d, { weekday: "long", day: "numeric", month: "short" })}</CardDescription>
                <CardTitle className={cn("num text-lg", pnlClass(s ? n : null))}>{s ? signedInr(n, 0) : "No session"}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-12">
                  {sp.length > 1 && (
                    <ChartContainer config={{ v: { label: "P&L", color: n >= 0 ? "var(--profit)" : "var(--loss)" } }} className="h-12 w-full aspect-auto">
                      <LineChart data={sp} margin={{ top: 4, bottom: 4, left: 0, right: 0 }}>
                        <ReferenceLine y={0} stroke="var(--border)" />
                        <Line dataKey="v" dot={false} strokeWidth={1.5} stroke="var(--color-v)" type="monotone" isAnimationActive={false} />
                      </LineChart>
                    </ChartContainer>
                  )}
                </div>
                <div className="num text-muted-foreground mt-2 flex justify-between text-xs">
                  <span>{s?.trades ?? 0} trades</span>
                  <span>{s?.trades ? `${Math.round((s.wins / s.trades) * 100)}% won` : ""}</span>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>P&L per day, split by session</CardTitle>
          <CardDescription>Which session made or lost money each day</CardDescription>
        </CardHeader>
        <CardContent className="px-2 sm:px-6">
          <ChartContainer config={config} className="h-[240px] w-full">
            <BarChart data={barData} margin={{ left: 4, right: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="day" tickLine={false} axisLine={false} />
              <YAxis domain={[(m: number) => Math.min(0, m), (m: number) => Math.max(0, m)]} tickLine={false} axisLine={false} width={60} tickFormatter={(v) => `₹${(v / 1000).toFixed(1)}k`} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => <span className="num">{config[name as string]?.label}: {signedInr(Number(v))}</span>} />} />
              <ChartLegend content={<ChartLegendContent />} />
              {sessions.map((k) => <Bar key={k} dataKey={k} fill={`var(--color-${k})`} radius={3} />)}
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  )
}
