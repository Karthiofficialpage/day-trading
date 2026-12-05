"use client"

import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { fmtDate, inr, inrShort, signedInr } from "@/lib/format"

const config = {
  equity: { label: "Equity", color: "var(--chart-2)" },
  drawdown: { label: "Drawdown", color: "var(--loss)" },
} satisfies ChartConfig

type Point = { date: string; equity: number; drawdown: number }

/** shadcn area chart: equity on top, drawdown underneath (shared x axis). */
export function EquityCard({ curve, title = "Equity curve", tick }: { curve: Point[]; title?: string; tick: Intl.DateTimeFormatOptions }) {
  const mdd = Math.min(0, ...curve.map((c) => c.drawdown))
  const fmtTick = (d: string) => fmtDate(d, tick)
  return (
    <Card className="@container/card">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>Account value after charges, and how far it fell from its peak</CardDescription>
        <CardAction><Badge variant="outline" className="num text-loss">Max DD {signedInr(mdd, 0)}</Badge></CardAction>
      </CardHeader>
      <CardContent className="space-y-2 px-2 sm:px-6">
        <ChartContainer config={config} className="aspect-auto h-[200px] w-full">
          <AreaChart data={curve} margin={{ left: 0, right: 8 }} syncId="eq">
            <defs>
              <linearGradient id="fillEquity" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-equity)" stopOpacity={0.5} />
                <stop offset="95%" stopColor="var(--color-equity)" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" hide />
            <YAxis tickLine={false} axisLine={false} width={84} domain={["auto", "auto"]} tickFormatter={(v) => inr(v, 0)} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" labelFormatter={(d) => fmtDate(String(d))} formatter={(v) => <span className="num">Equity {inr(Number(v))}</span>} />} />
            <Area dataKey="equity" type="monotone" fill="url(#fillEquity)" stroke="var(--color-equity)" strokeWidth={2} />
          </AreaChart>
        </ChartContainer>
        <ChartContainer config={config} className="aspect-auto h-[90px] w-full">
          <AreaChart data={curve} margin={{ left: 0, right: 8 }} syncId="eq">
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={fmtTick} />
            <YAxis tickLine={false} axisLine={false} width={84} domain={[Math.min(mdd, -1), 0]} tickCount={2} tickFormatter={(v) => inrShort(v)} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" labelFormatter={(d) => fmtDate(String(d))} formatter={(v) => <span className="num">Drawdown {signedInr(Number(v))}</span>} />} />
            <Area dataKey="drawdown" type="stepAfter" fill="var(--color-drawdown)" fillOpacity={0.2} stroke="var(--color-drawdown)" strokeWidth={1.5} />
          </AreaChart>
        </ChartContainer>
        
      </CardContent>
    </Card>
  )
}
