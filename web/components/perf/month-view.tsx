"use client"

import * as React from "react"
import type { DayButton } from "react-day-picker"
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts"

import { EquityCard } from "@/components/perf/equity-card"
import { Kpi, KpiGrid, trendOf } from "@/components/perf/kpi"
import { aggregate, equityCurve, heat, mondayOf, type DayStat } from "@/components/perf/utils"
import { Calendar, CalendarDayButton } from "@/components/ui/calendar"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fmtDate, inr, inrShort, isoDate, parseDate, pct, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

const wkConfig = { net: { label: "Net P&L", color: "var(--chart-2)" } } satisfies ChartConfig

export function MonthView({
  month, days, startEquity, holidays, onOpenDay, onOpenWeek,
}: {
  month: string // YYYY-MM-01
  days: Map<string, DayStat>
  startEquity: number
  holidays: Record<string, string>
  onOpenDay: (d: string) => void
  onOpenWeek: (monday: string) => void
}) {
  const ym = month.slice(0, 7)
  const inMonth = [...days.values()].filter((d) => d.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date))
  const a = aggregate(inMonth)
  const max = Math.max(1, ...inMonth.map((d) => Math.abs(d.net)))
  const curve = equityCurve(inMonth, startEquity)
  const weeks = Object.entries(
    inMonth.reduce<Record<string, number>>((acc, d) => {
      const k = mondayOf(d.date)
      acc[k] = (acc[k] ?? 0) + d.net
      return acc
    }, {}),
  ).map(([k, v]) => ({ week: k, label: `w/c ${fmtDate(k, { day: "numeric", month: "short" })}`, net: Math.round(v) }))
  const mdd = Math.min(0, ...curve.map((c) => c.drawdown))

  const DayCell = React.useCallback(
    (props: React.ComponentProps<typeof DayButton>) => {
      const iso = isoDate(props.day.date)
      const s = days.get(iso)
      const hol = holidays[iso]
      const outside = props.modifiers.outside
      const btn = (
        <CalendarDayButton
          {...props}
          style={{ background: !outside && s ? heat(s.net, max) : undefined }}
          className={cn("m-0.5 !h-[calc(100%-4px)] !w-[calc(100%-4px)] items-start justify-start gap-0.5 rounded-md p-1.5 text-left", outside && "opacity-30")}
        >
          <span className="num text-[11px] !opacity-70">{props.day.date.getDate()}</span>
          {!outside && s && (
            <>
              <span className={cn("num text-xs font-semibold !opacity-100", s.net > 0 ? "text-profit" : s.net < 0 ? "text-loss" : "")}>{inrShort(s.net)}</span>
              <span className="num text-[10px] !opacity-60">{s.trades} tr</span>
            </>
          )}
          {!outside && !s && hol && <span className="line-clamp-2 text-[9px] !opacity-60">{hol}</span>}
        </CalendarDayButton>
      )
      if (!s || outside) return btn
      return (
        <Tooltip>
          <TooltipTrigger asChild>{btn}</TooltipTrigger>
          <TooltipContent className="num">
            {fmtDate(iso, { weekday: "short", day: "numeric", month: "short" })}: {signedInr(s.net)} · {s.trades} trades · charges {inr(s.charges)}
          </TooltipContent>
        </Tooltip>
      )
    },
    [days, holidays, max],
  )

  return (
    <div className="space-y-4">
      <KpiGrid className="xl:grid-cols-5">
        <Kpi label="Month net P&L" value={signedInr(a.net)} valueClass={pnlClass(a.net)} trend={trendOf(a.net, pct((a.net / startEquity) * 100))} footer={a.net >= 0 ? "Profitable month" : "Losing month"} sub={`${pct((a.net / startEquity) * 100)} on ${inrShort(startEquity)}`} />
        <Kpi label="Trades" value={a.trades} sub={a.trades ? `${Math.round((a.wins / a.trades) * 100)}% win rate` : "—"} />
        <Kpi label="Green / red days" value={`${a.green} / ${a.red}`} sub={`${a.days} trading days`} />
        <Kpi label="Best / worst day" value={<span className="text-base"><span className="text-profit">{inrShort(a.best)}</span> / <span className="text-loss">{inrShort(a.worst)}</span></span>} />
        <Kpi label="Charges · max DD" value={inr(a.charges, 0)} sub={`drawdown ${signedInr(mdd, 0)}`} />
      </KpiGrid>

      <div className="grid gap-4 xl:grid-cols-[auto_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>{fmtDate(month, { month: "long", year: "numeric" })}</CardTitle>
            <CardDescription>Green = profit, red = loss (darker = bigger). Click a day for its chart.</CardDescription>
          </CardHeader>
          <CardContent className="px-2 sm:px-6">
            <Calendar
              mode="single"
              month={parseDate(month)}
              hideNavigation
              showOutsideDays
              weekStartsOn={1}
              onSelect={(d) => d && days.has(isoDate(d)) && onOpenDay(isoDate(d))}
              className="[--cell-size:--spacing(16)] p-1"
              components={{ DayButton: DayCell }}
            />
          </CardContent>
        </Card>

        <div className="grid gap-4">
          <EquityCard curve={curve} tick={{ day: "numeric", month: "short" }} />
          <Card>
            <CardHeader><CardTitle>Weekly P&L</CardTitle></CardHeader>
            <CardContent className="px-2 sm:px-6">
              <ChartContainer config={wkConfig} className="h-[150px] w-full">
                <BarChart data={weeks} margin={{ left: 4, right: 8 }} onClick={(e) => { const w = weeks[Number(e?.activeTooltipIndex)]; if (w) onOpenWeek(w.week) }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} />
                  <YAxis tickLine={false} axisLine={false} width={64} domain={[(m: number) => Math.min(0, m), (m: number) => Math.max(0, m)]} tickFormatter={(v) => inrShort(v)} />
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <ChartTooltip content={<ChartTooltipContent formatter={(v) => signedInr(Number(v))} />} />
                  <Bar dataKey="net" radius={4} className="cursor-pointer">
                    {weeks.map((w) => <Cell key={w.week} fill={w.net >= 0 ? "var(--profit)" : "var(--loss)"} />)}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
