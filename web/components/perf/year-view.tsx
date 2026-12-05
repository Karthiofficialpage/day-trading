"use client"

import * as React from "react"
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts"

import { EquityCard } from "@/components/perf/equity-card"
import { Kpi, KpiGrid, TableFrame, trendOf } from "@/components/perf/kpi"
import { aggregate, equityCurve, heat, type DayStat } from "@/components/perf/utils"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fmtDate, inr, inrShort, isoDate, pct, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const mConfig = { net: { label: "Net P&L", color: "var(--chart-2)" } } satisfies ChartConfig

function MiniMonth({ year, m, days, max, onDay }: { year: number; m: number; days: Map<string, DayStat>; max: number; onDay: (d: string) => void }) {
  // GitHub-style grid: columns = weeks, rows = Mon..Fri
  const first = new Date(year, m, 1)
  const lead = (first.getDay() + 6) % 7
  const n = new Date(year, m + 1, 0).getDate()
  const cols: (string | null)[][] = []
  for (let d = 1 - lead; d <= n; d += 7) {
    const col: (string | null)[] = []
    for (let w = 0; w < 5; w++) {
      const day = d + w
      col.push(day >= 1 && day <= n ? isoDate(new Date(year, m, day)) : null)
    }
    cols.push(col)
  }
  return (
    <div className="flex gap-[3px]">
      {cols.map((col, i) => (
        <div key={i} className="flex flex-col gap-[3px]">
          {col.map((iso, j) => {
            const s = iso ? days.get(iso) : undefined
            const cell = (
              <button
                key={j}
                disabled={!s}
                onClick={(e) => { e.stopPropagation(); if (iso && s) onDay(iso) }}
                className={cn("size-3.5 rounded-[3px]", !iso ? "invisible" : s ? "ring-ring hover:ring-1" : "bg-muted")}
                style={{ background: s ? heat(s.net, max) ?? "var(--muted)" : undefined }}
              />
            )
            return s && iso ? (
              <Tooltip key={j}>
                <TooltipTrigger asChild>{cell}</TooltipTrigger>
                <TooltipContent className="num">{fmtDate(iso, { weekday: "short", day: "numeric", month: "short" })}: {signedInr(s.net)} · {s.trades} trades</TooltipContent>
              </Tooltip>
            ) : cell
          })}
        </div>
      ))}
    </div>
  )
}

export function YearView({
  year, days, capital, startEquity, sessions, onOpenMonth, onOpenDay,
}: {
  year: number; days: Map<string, DayStat>; capital: number; startEquity: number; sessions: string[]
  onOpenMonth: (m: string) => void; onOpenDay: (d: string) => void
}) {
  const inYear = [...days.values()].filter((d) => d.date.startsWith(String(year))).sort((a, b) => a.date.localeCompare(b.date))
  const a = aggregate(inYear)
  const max = Math.max(1, ...inYear.map((d) => Math.abs(d.net)))
  const curve = equityCurve(inYear, startEquity)
  const mdd = Math.min(0, ...curve.map((c) => c.drawdown))
  const months = MONTHS.map((label, m) => {
    const md = inYear.filter((d) => +d.date.slice(5, 7) === m + 1)
    const g = aggregate(md)
    const s: Record<string, number> = {}
    for (const k of sessions) s[k] = md.reduce((x, d) => x + (d.byS[k] ?? 0), 0)
    return { m, label, ...g, s }
  })
  const sessionTotals = Object.fromEntries(sessions.map((k) => [k, months.reduce((x, mm) => x + mm.s[k], 0)]))

  return (
    <div className="space-y-4">
      <KpiGrid className="xl:grid-cols-5">
        <Kpi label={`${year} net P&L`} value={signedInr(a.net, 0)} valueClass={pnlClass(a.net)} trend={trendOf(a.net, pct((a.net / startEquity) * 100))} footer={`${a.days} trading days`} sub={`${pct((a.net / startEquity) * 100)} return`} />
        <Kpi label="Ending capital" value={inr(startEquity + a.net, 0)} sub={`started ${inrShort(startEquity)} (run capital ${inrShort(capital)})`} />
        <Kpi label="Trades" value={a.trades} sub={a.trades ? `${Math.round((a.wins / a.trades) * 100)}% win rate` : "—"} />
        <Kpi label="Green / red days" value={`${a.green} / ${a.red}`} sub={`${a.days} trading days`} />
        <Kpi label="Charges · max DD" value={inr(a.charges, 0)} sub={`drawdown ${signedInr(mdd, 0)}`} />
      </KpiGrid>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {months.map((mm) => (
          <Card key={mm.m} onClick={() => onOpenMonth(`${year}-${String(mm.m + 1).padStart(2, "0")}-01`)}
            className={cn("hover:border-ring cursor-pointer gap-2 py-3 transition-colors", !mm.days && "opacity-60")}>
            <CardHeader>
              <CardDescription className="flex justify-between text-xs"><span>{mm.label} {year}</span><span className="num">{mm.trades ? `${mm.trades} tr` : ""}</span></CardDescription>
              <CardTitle className={cn("num text-base", pnlClass(mm.days ? mm.net : null))}>{mm.days ? signedInr(mm.net, 0) : "—"}</CardTitle>
            </CardHeader>
            <CardContent>
              <MiniMonth year={year} m={mm.m} days={days} max={max} onDay={onOpenDay} />
              <div className="num text-muted-foreground mt-2 text-[11px]">{mm.days ? `${pct((mm.net / startEquity) * 100)} · ${mm.green}↑ ${mm.red}↓` : "no data"}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <EquityCard curve={curve} tick={{ month: "short" }} />
        <Card>
          <CardHeader><CardTitle>Monthly P&L</CardTitle></CardHeader>
          <CardContent className="px-2 sm:px-6">
            <ChartContainer config={mConfig} className="h-[220px] w-full">
              <BarChart data={months} margin={{ left: 4, right: 8 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} />
                <YAxis domain={[(m: number) => Math.min(0, m), (m: number) => Math.max(0, m)]} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => inrShort(v)} />
                <ReferenceLine y={0} stroke="var(--border)" />
                <ChartTooltip content={<ChartTooltipContent formatter={(v) => signedInr(Number(v))} />} />
                <Bar dataKey="net" radius={4}>{months.map((mm) => <Cell key={mm.m} fill={mm.net >= 0 ? "var(--profit)" : "var(--loss)"} />)}</Bar>
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {sessions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Session × month</CardTitle>
            <CardDescription>Which session makes money in which month</CardDescription>
          </CardHeader>
          <CardContent>
            <TableFrame>
            <Table className="num">
              <TableHeader>
                <TableRow><TableHead>Session</TableHead>{MONTHS.map((m) => <TableHead key={m} className="text-right">{m}</TableHead>)}<TableHead className="text-right">Total</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {sessions.map((k) => (
                  <TableRow key={k}>
                    <TableCell className="font-medium">{k === "S1" ? "Session 1" : k === "S2" ? "Session 2" : k}</TableCell>
                    {months.map((mm) => (
                      <TableCell key={mm.m} className="text-right" style={{ background: heat(mm.s[k], Math.max(1, ...months.map((x) => Math.abs(x.s[k])))) }}>
                        {mm.days ? inrShort(mm.s[k]) : ""}
                      </TableCell>
                    ))}
                    <TableCell className={cn("text-right font-semibold", pnlClass(sessionTotals[k]))}>{inrShort(sessionTotals[k])}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>All</TableCell>
                  {months.map((mm) => <TableCell key={mm.m} className={cn("text-right", pnlClass(mm.days ? mm.net : null))}>{mm.days ? inrShort(mm.net) : ""}</TableCell>)}
                  <TableCell className={cn("text-right font-semibold", pnlClass(a.net))}>{inrShort(a.net)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </TableFrame>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
