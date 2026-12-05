"use client"

import * as React from "react"
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts"

import { CandleChart, type Overlay } from "@/components/charts/candle-chart"
import { DayCompare, type DaySummary } from "@/components/perf/day-compare"
import { Kpi, KpiGrid, TableFrame, trendOf } from "@/components/perf/kpi"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type DayDetail } from "@/lib/api"
import { fmtDate, hhmm, inr, pnlClass, price, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

const pnlConfig = { value: { label: "P&L", color: "var(--chart-2)" } } satisfies ChartConfig

export function DayView({ runId, date, session }: { runId: string; date: string; session: string }) {
  const [symbol, setSymbol] = React.useState<string>()
  const [d, setD] = React.useState<DayDetail | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [compare, setCompare] = React.useState<DaySummary[]>([])
  React.useEffect(() => {
    api<DaySummary[]>(`/days/NIFTY?end=${date}&n=11`).then(setCompare).catch(() => setCompare([]))
  }, [date])

  React.useEffect(() => {
    setLoading(true)
    api<DayDetail>(`/runs/${runId}/day/${date}${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ""}`)
      .then(setD)
      .finally(() => setLoading(false))
  }, [runId, date, symbol])

  if (loading && !d) return <Skeleton className="h-[520px] w-full" />
  if (!d) return null

  const trades = d.trades.filter((t) => session === "all" || t.session === session)
  const net = trades.reduce((a, t) => a + t.net, 0)
  const gross = trades.reduce((a, t) => a + t.gross, 0)
  const charges = trades.reduce((a, t) => a + t.charges, 0)
  const wins = trades.filter((t) => t.net > 0).length
  const bySession = Object.entries(
    d.trades.reduce<Record<string, { net: number; n: number }>>((acc, t) => {
      const k = t.session_label || t.session || "—"
      acc[k] = { net: (acc[k]?.net ?? 0) + t.net, n: (acc[k]?.n ?? 0) + 1 }
      return acc
    }, {}),
  )
  const overlays: Overlay[] = Object.entries(d.overlays).map(([k, v]) => ({ key: k, label: k.replace("_", " "), data: v, dashed: k.startsWith("or_") }))
  const curve = d.pnl_curve.map((p) => ({ t: hhmm(p.time), value: p.value }))
  const last = curve.at(-1)?.value ?? 0

  return (
    <div className="flex flex-col gap-6">
      {!d.is_trading_day && (
        <Card><CardContent className="text-muted-foreground  text-sm">{d.holiday ? `NSE holiday: ${d.holiday}` : "Not a trading day."}</CardContent></Card>
      )}
      <KpiGrid className="xl:grid-cols-5">
        <Kpi label="Net P&L" value={signedInr(net)} valueClass={pnlClass(net)} trend={trendOf(net, `${wins}/${trades.length} won`)} sub={`${fmtDate(date, { weekday: "long", day: "numeric", month: "short" })}`} />
        <Kpi label="Gross P&L" value={signedInr(gross)} valueClass={pnlClass(gross)} />
        <Kpi label="Charges" value={inr(charges)} sub={gross ? `${Math.abs((charges / gross) * 100).toFixed(0)}% of gross` : undefined} />
        <Kpi label="Trades" value={trades.length} sub={trades.length ? `${wins} won · ${trades.length - wins} lost` : "no trades"} />
        <Kpi label="Win rate" value={trades.length ? `${Math.round((wins / trades.length) * 100)}%` : "—"} />
      </KpiGrid>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>NIFTY 50 · {d.timeframe} candles</CardTitle>
            <CardDescription>Shaded = sessions {d.sessions}. Arrows are entries, circles are exits.</CardDescription>
            <CardAction><Badge variant="outline" className="num">{d.trades.length} trades</Badge></CardAction>
          </CardHeader>
          <CardContent className="h-[440px] px-2 sm:px-4">
            {d.bars.length ? (
              <CandleChart bars={d.bars} overlays={overlays} markers={d.markers} sessions={d.sessions} tools storageKey={d.symbol} />
            ) : (
              <div className="text-muted-foreground grid h-full place-items-center text-sm">No bars for {d.symbol} on this day.</div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Intraday P&L (all sessions)</CardTitle>
              <CardDescription className={cn("num text-xs", pnlClass(last))}>Closed at {signedInr(last)}</CardDescription>
            </CardHeader>
            <CardContent className="px-2 sm:px-6">
              <ChartContainer config={pnlConfig} className="h-[170px] w-full">
                <AreaChart data={curve} margin={{ left: 4, right: 8 }}>
                  <defs>
                    <linearGradient id="pnlFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={last >= 0 ? "var(--profit)" : "var(--loss)"} stopOpacity={0.35} />
                      <stop offset="95%" stopColor={last >= 0 ? "var(--profit)" : "var(--loss)"} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="t" tickLine={false} axisLine={false} minTickGap={40} />
                  <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => `₹${(v / 1000).toFixed(1)}k`} />
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <ChartTooltip content={<ChartTooltipContent formatter={(v) => signedInr(Number(v))} />} />
                  <Area dataKey="value" type="stepAfter" stroke={last >= 0 ? "var(--profit)" : "var(--loss)"} fill="url(#pnlFill)" strokeWidth={2} />
                </AreaChart>
              </ChartContainer>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>By session</CardTitle></CardHeader>
            <CardContent className="num space-y-2  text-sm">
              {bySession.length ? bySession.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between">
                  <span className="text-muted-foreground">{k} <Badge variant="secondary" className="ml-1 text-[10px]">{v.n}</Badge></span>
                  <span className={cn("font-medium", pnlClass(v.net))}>{signedInr(v.net)}</span>
                </div>
              )) : <p className="text-muted-foreground text-xs">No trades this day.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      {compare.length > 1 && compare.at(-1)?.date === date && <DayCompare days={compare} />}

      <Card>
        <CardHeader><CardTitle>Trades</CardTitle></CardHeader>
        <CardContent>
          <TableFrame>
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>Symbol</TableHead><TableHead>Side</TableHead><TableHead>Session</TableHead><TableHead className="text-right">Qty</TableHead>
                <TableHead>Entry</TableHead><TableHead>Exit</TableHead><TableHead>Exit reason</TableHead>
                <TableHead className="text-right">Gross</TableHead><TableHead className="text-right">Charges</TableHead><TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {trades.map((t, i) => (
                <TableRow key={i} className="cursor-pointer" onClick={() => setSymbol(t.symbol)}>
                  <TableCell className="font-medium">{t.symbol}</TableCell>
                  <TableCell><Badge variant="outline" className={cn("border-transparent text-[10px]", t.direction === "LONG" ? "bg-buy/15 text-buy" : "bg-sell/15 text-sell")}>{t.direction}</Badge></TableCell>
                  <TableCell className="text-muted-foreground">{t.session_label}</TableCell>
                  <TableCell className="text-right">{t.qty}</TableCell>
                  <TableCell>{t.entry_ts.slice(11, 16)} @ {price(t.entry_price)}</TableCell>
                  <TableCell>{t.exit_ts.slice(11, 16)} @ {price(t.exit_price)}</TableCell>
                  <TableCell className="text-muted-foreground">{t.exit_reason}</TableCell>
                  <TableCell className={cn("text-right", pnlClass(t.gross))}>{signedInr(t.gross)}</TableCell>
                  <TableCell className="text-muted-foreground text-right">{inr(t.charges)}</TableCell>
                  <TableCell className={cn("text-right font-medium", pnlClass(t.net))}>{signedInr(t.net)}</TableCell>
                </TableRow>
              ))}
              {!trades.length && <TableRow><TableCell colSpan={10} className="text-muted-foreground h-16 text-center">No trades{session !== "all" ? " in this session" : ""}.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableFrame>
        </CardContent>
      </Card>
    </div>
  )
}
