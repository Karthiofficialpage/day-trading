"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowRight } from "lucide-react"

import { E1Report } from "@/components/e1/e1-report"
import { PerfViews } from "@/components/perf/perf-views"
import { TableFrame } from "@/components/perf/kpi"
import { RunHeader, RunKpis } from "@/components/run-summary"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type RunDetail, type RunListItem, type TradeRow } from "@/lib/api"
import { inr, pnlClass, price, signedInr } from "@/lib/format"
import { useReplay } from "@/lib/replay-store"
import { cn } from "@/lib/utils"

export default function Dashboard() {
  const [runs, setRuns] = React.useState<RunListItem[] | null>(null)
  const [run, setRun] = React.useState<RunDetail | null>(null)
  const [recent, setRecent] = React.useState<TradeRow[]>([])
  const [e1, setE1] = React.useState<RunDetail | null>(null)
  const tick = useReplay()

  React.useEffect(() => {
    api<RunListItem[]>("/runs").then((r) => {
      setRuns(r)
      if (r[0]) {
        api<RunDetail>(`/runs/${r[0].id}`).then(setRun)
        api<TradeRow[]>(`/runs/${r[0].id}/trades`).then((t) => setRecent(t.slice(-6).reverse()))
      }
      const e = r.find((x) => x.strategy_key === "e1_5m")
      if (e) api<RunDetail>(`/runs/${e.id}`).then(setE1)
    }).catch(() => setRuns([]))
  }, [])

  return (
    <div className="@container/main mx-auto flex w-full max-w-[1600px] flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground">Latest NIFTY 50 backtest at a glance. Amounts in ₹ after Zerodha-style charges.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild><Link href="/compare">Compare runs</Link></Button>
          <Button asChild><Link href="/lab">New backtest <ArrowRight /></Link></Button>
        </div>
      </div>

      {runs && !runs.length && (
        <Card>
          <CardHeader>
            <CardTitle>No backtests yet</CardTitle>
            <CardDescription>Run a strategy in the Lab to fill this dashboard.</CardDescription>
          </CardHeader>
          <CardFooter><Button asChild><Link href="/lab">Open the Lab</Link></Button></CardFooter>
        </Card>
      )}

      {e1 && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold tracking-tight">E1 · 5-minute test</h2>
            <RunHeader run={e1} />
            <Button variant="link" asChild className="px-0"><Link href={`/results?run=${e1.id}`}>Full results →</Link></Button>
          </div>
          <E1Report run={e1} />
        </section>
      )}

      {runs?.length && !(e1 && runs[0].id === e1.id) ? (
        !run ? <Skeleton className="h-96 w-full rounded-xl" /> : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <RunHeader run={run} />
              <Button variant="link" asChild className="px-0"><Link href={`/results?run=${run.id}`}>Full results →</Link></Button>
            </div>
            <RunKpis run={run} />
            <div className="grid gap-6 2xl:grid-cols-[1fr_400px]">
              <PerfViews run={run} initialView="month" />
              <div className="flex flex-col gap-6">
                {tick && (
                  <Card>
                    <CardHeader>
                      <CardDescription>Replay account · {tick.date}</CardDescription>
                      <CardTitle className={cn("num text-2xl font-semibold tabular-nums", pnlClass(tick.funds.net_pnl))}>{signedInr(tick.funds.net_pnl)}</CardTitle>
                      <CardAction><Button variant="outline" size="sm" asChild><Link href="/?tab=positions">Terminal</Link></Button></CardAction>
                    </CardHeader>
                    <CardFooter className="num text-muted-foreground text-sm">
                      {tick.trades.length} closed trades · charges {inr(tick.funds.charges.total)}
                    </CardFooter>
                  </Card>
                )}
                <Card>
                  <CardHeader>
                    <CardTitle>Latest trades</CardTitle>
                    <CardDescription>From this run</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <TableFrame>
                      <Table className="num">
                        <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Side</TableHead><TableHead className="text-right">Net</TableHead></TableRow></TableHeader>
                        <TableBody>
                          {recent.map((t, i) => (
                            <TableRow key={i}>
                              <TableCell>
                                <div className="font-medium">{t.entry_ts.slice(0, 10)}</div>
                                <div className="text-muted-foreground text-sm">{t.entry_ts.slice(11, 16)} @ {price(t.entry_price)}</div>
                              </TableCell>
                              <TableCell><Badge variant="outline" className={t.direction === "LONG" ? "text-buy" : "text-sell"}>{t.direction}</Badge></TableCell>
                              <TableCell className={cn("text-right font-medium", pnlClass(t.net))}>{signedInr(t.net, 0)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableFrame>
                  </CardContent>
                </Card>
              </div>
            </div>
          </>
        )
      ) : null}
    </div>
  )
}
