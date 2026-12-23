"use client"

import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

import { CandleChart, type PriceLineSpec } from "@/components/charts/candle-chart"
import type { LayerCtx } from "@/components/charts/opening-lines"
import { DatePicker } from "@/components/date-picker"
import { Kpi, KpiGrid, TableFrame } from "@/components/perf/kpi"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type Bar, type Marker, type RunDetail } from "@/lib/api"
import { fmtDate, hhmm, inr, inrShort, pnlClass, price, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

/** One block of E1 stats (engine e1_5m._stats). */
export type E1Stats = {
  key?: string; trades: number; success_pct?: number; win_pct?: number; points?: number; gross?: number
  charges?: number; net?: number; exp_success_pct?: number; exp_points?: number; same_outcome_pct?: number
  avg_slip_pts?: number; stops?: number; squareoffs?: number
}
export type E1ReportData = {
  rules: Record<string, number | string>
  totals: E1Stats; by_year: E1Stats[]; by_source: E1Stats[]; by_side: E1Stats[]
  counts: Record<string, number>
  coverage: Record<string, { days_5m: number; days_traded: number; no_1m: number; doji: number; first: string | null; last: string | null }>
  sources: Record<string, string>
}
type E1Trade = {
  direction: "LONG" | "SHORT"; entry_ts: string; entry_price: number; exit_ts: string; exit_price: number
  net: number; gross: number; charges: number; exit_reason: string; option: string; premium_in: number; premium_out: number
  signal_ts: string; signal_close: number; level: number; line: number; target: number; stop: number; points: number
  exp_entry: number; exp_target: number; exp_exit_ts: string; exp_exit: number; exp_reason: string; exp_points: number
}
type DayData = {
  date: string; source: string | null; source_label: string; bars: Bar[]; opening: Bar[]
  line: { line: number | null; combo: string; why: string } | null; levels: number[]; band: number; step: number; trades: E1Trade[]
}
type DayRow = { day: string; trades: number; net: number; targets: number; points: number; exp_points: number }

const t = (iso: string) => Math.floor(Date.parse(`${iso}Z`) / 1000)
const pts = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}`)
const pc = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(1)}%`)
const REASON: Record<string, string> = { target: "Target", stop: "Stop", "square-off 15:20": "15:20 square-off", "day end": "Day end" }

export function e1Report(run: RunDetail | null): E1ReportData | null {
  const r = (run?.summary as { e1_5m?: E1ReportData } | undefined)?.e1_5m
  return run?.strategy.key === "e1_5m" && r ? r : null
}

function StatsTable({ rows, keyLabel }: { rows: E1Stats[]; keyLabel: string }) {
  return (
    <TableFrame>
      <Table className="num">
        <TableHeader>
          <TableRow>
            <TableHead>{keyLabel}</TableHead>
            <TableHead className="text-right">Trades</TableHead>
            <TableHead className="text-right">Success %</TableHead>
            <TableHead className="text-right">Expected %</TableHead>
            <TableHead className="text-right">Win % (₹)</TableHead>
            <TableHead className="text-right">Points</TableHead>
            <TableHead className="text-right">Expected pts</TableHead>
            <TableHead className="text-right">Charges</TableHead>
            <TableHead className="text-right">Net P&amp;L</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key}>
              <TableCell className="font-medium">{r.key}</TableCell>
              <TableCell className="text-right">{r.trades.toLocaleString("en-IN")}</TableCell>
              <TableCell className="text-right font-medium">{pc(r.success_pct)}</TableCell>
              <TableCell className="text-muted-foreground text-right">{pc(r.exp_success_pct)}</TableCell>
              <TableCell className="text-right">{pc(r.win_pct)}</TableCell>
              <TableCell className={cn("text-right", pnlClass(r.points))}>{pts(r.points)}</TableCell>
              <TableCell className={cn("text-right", pnlClass(r.exp_points))}>{pts(r.exp_points)}</TableCell>
              <TableCell className="text-muted-foreground text-right">{inr(r.charges, 0)}</TableCell>
              <TableCell className={cn("text-right font-medium", pnlClass(r.net))}>{signedInr(r.net, 0)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableFrame>
  )
}

/** Expected (dashed, in at the signal close) vs actual (solid, filled at the next open) trend lines. */
function tradeLayer(trades: E1Trade[], show: { expected: boolean; actual: boolean }, picked: number | null) {
  return ({ toX, toY, col }: LayerCtx) => {
    let out = ""
    trades.forEach((tr, i) => {
      const dim = picked != null && picked !== i ? 0.25 : 1
      const line = (t1: number, p1: number, t2: number, p2: number, stroke: string, dash: string, w = 2) => {
        const x1 = toX(t1), y1 = toY(p1), x2 = toX(t2), y2 = toY(p2)
        if (x1 == null || y1 == null || x2 == null || y2 == null) return ""
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}" stroke-dasharray="${dash}" opacity="${dim}"/>` +
          `<circle cx="${x1}" cy="${y1}" r="3.5" fill="${stroke}" opacity="${dim}"/><circle cx="${x2}" cy="${y2}" r="3.5" fill="none" stroke="${stroke}" stroke-width="1.5" opacity="${dim}"/>`
      }
      const level = (t1: number, t2: number, p: number, stroke: string) => {
        const x1 = toX(t1), x2 = toX(t2), y = toY(p)
        if (x1 == null || x2 == null || y == null) return ""
        return `<line x1="${x1 - 6}" y1="${y}" x2="${x2 + 6}" y2="${y}" stroke="${stroke}" stroke-width="1" stroke-dasharray="2 3" opacity="${dim * 0.9}"/>`
      }
      const sig = t(tr.signal_ts), fill = t(tr.entry_ts), ex = t(tr.exit_ts), eex = t(tr.exp_exit_ts)
      const win = tr.net > 0
      if (show.actual || show.expected) {
        out += level(fill, Math.max(ex, eex), tr.target, col("--profit")) + level(fill, Math.max(ex, eex), tr.stop, col("--loss"))
      }
      if (show.expected) out += line(sig, tr.exp_entry, eex, tr.exp_exit, col("--muted-foreground"), "6 4")
      if (show.actual) out += line(fill, tr.entry_price, ex, tr.exit_price, col(win ? "--profit" : "--loss"), "0", 2.5)
    })
    return out
  }
}

function TradeChart({ runId }: { runId: string }) {
  const [days, setDays] = React.useState<DayRow[] | null>(null)
  const [day, setDay] = React.useState<string>("")
  const [d, setD] = React.useState<DayData | null>(null)
  const [show, setShow] = React.useState({ expected: true, actual: true })
  const [picked, setPicked] = React.useState<number | null>(null)

  React.useEffect(() => {
    api<DayRow[]>(`/e1-5m/${runId}/days`).then((rows) => {
      setDays(rows)
      setDay(rows.length ? rows[rows.length - 1].day : "")
    })
  }, [runId])
  React.useEffect(() => {
    if (!day) return
    setPicked(null)
    api<DayData>(`/e1-5m/${runId}/day/${day}`).then(setD)
  }, [runId, day])

  const idx = days?.findIndex((x) => x.day === day) ?? -1
  const row = idx >= 0 ? days![idx] : null
  const years = React.useMemo(() => [...new Set((days ?? []).map((x) => x.day.slice(0, 4)))], [days])
  const layers = React.useMemo(() => tradeLayer(d?.trades ?? [], show, picked), [d, show, picked])
  const markers: Marker[] = React.useMemo(() => (d?.trades ?? []).flatMap((tr, i) => {
    const long = tr.direction === "LONG"
    return [
      { time: t(tr.entry_ts), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", kind: "entry",
        text: `#${i + 1}`, price: tr.entry_price } as Marker,
      { time: t(tr.exit_ts), position: long ? "aboveBar" : "belowBar", shape: "circle", kind: "exit", win: tr.net > 0,
        text: tr.exit_reason === "target" ? "T" : tr.exit_reason === "stop" ? "S" : "Sq", price: tr.exit_price } as Marker,
    ]
  }).sort((a, b) => a.time - b.time), [d])
  const priceLines: PriceLineSpec[] = React.useMemo(() => {
    if (!d?.line?.line) return []
    const line = d.line.line
    return d.levels.map((p) => ({
      price: p, color: Math.abs(p - line) < 0.01 ? "buy" : "muted", dashed: Math.abs(p - line) >= 0.01,
      title: Math.abs(p - line) < 0.01 ? "Start line" : `${p > line ? "+" : ""}${Math.round(p - line)}`,
    }))
  }, [d])

  if (days && !days.length) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trades on the chart · expected vs actual</CardTitle>
        <CardDescription>
          5-minute candles. Dashed grey = expected (in at the signal candle&apos;s close, the plan&apos;s target / stop).
          Solid = actual (bought at the next candle&apos;s open, out where the order filled), green when it made money.
          Dotted lines are each trade&apos;s target (green) and stop (red, the signal candle&apos;s low / high).
        </CardDescription>
        <CardAction className="flex items-center gap-2">
          <Button size="icon" variant="outline" disabled={idx <= 0} onClick={() => setDay(days![idx - 1].day)}><ChevronLeft /></Button>
          <DatePicker value={day} onChange={setDay} enabled={days?.map((x) => x.day)} size="sm" align="end" />
          <Button size="icon" variant="outline" disabled={!days || idx >= days.length - 1} onClick={() => setDay(days![idx + 1].day)}><ChevronRight /></Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <div className="flex items-center gap-2"><Switch id="e1-exp" checked={show.expected} onCheckedChange={(v) => setShow((s) => ({ ...s, expected: v }))} /><Label htmlFor="e1-exp">Expected</Label></div>
          <div className="flex items-center gap-2"><Switch id="e1-act" checked={show.actual} onCheckedChange={(v) => setShow((s) => ({ ...s, actual: v }))} /><Label htmlFor="e1-act">Actual</Label></div>
          <Select value={day.slice(0, 4)} onValueChange={(y) => { const first = days?.find((x) => x.day.startsWith(y)); if (first) setDay(first.day) }}>
            <SelectTrigger size="sm" className="w-28"><SelectValue placeholder="Year" /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
          </Select>
          {d && (
            <div className="text-muted-foreground flex flex-wrap items-center gap-2">
              <Badge variant="outline">{d.source_label}</Badge>
              {d.line?.line != null && <Badge variant="outline" className="num">Start line {price(d.line.line)} · {d.line.why}</Badge>}
              {row && <Badge variant="outline" className={cn("num", pnlClass(row.net))}>{row.trades} trades · {row.targets} targets · {signedInr(row.net, 0)}</Badge>}
            </div>
          )}
        </div>
        <div className="h-[460px]">
          {!d ? <Skeleton className="h-full w-full" /> : d.bars.length ? (
            <CandleChart bars={d.bars} markers={markers} priceLines={priceLines} layers={layers} storageKey="e1-5m" />
          ) : <div className="text-muted-foreground grid h-full place-items-center text-sm">No 5-minute candles for this day.</div>}
        </div>
        {d && d.opening.length === 2 && (
          <p className="text-muted-foreground num text-sm">
            1-minute opening candles: 09:15 O {price(d.opening[0].open)} H {price(d.opening[0].high)} L {price(d.opening[0].low)} C {price(d.opening[0].close)} ·
            09:16 O {price(d.opening[1].open)} C {price(d.opening[1].close)} ({d.line?.combo})
          </p>
        )}
        {d && d.trades.length > 0 && (
          <TableFrame>
            <Table className="num">
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Side</TableHead>
                  <TableHead>Signal</TableHead>
                  <TableHead className="text-right">Expected in</TableHead>
                  <TableHead className="text-right">Actual in</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Stop</TableHead>
                  <TableHead>Expected out</TableHead>
                  <TableHead>Actual out</TableHead>
                  <TableHead className="text-right">Pts exp / act</TableHead>
                  <TableHead className="text-right">Option</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.trades.map((tr, i) => (
                  <TableRow key={i} className={cn("cursor-pointer", picked === i && "bg-muted")} onClick={() => setPicked(picked === i ? null : i)}>
                    <TableCell className="font-medium">{i + 1}</TableCell>
                    <TableCell><Badge variant="outline" className={tr.direction === "LONG" ? "text-buy" : "text-sell"}>{tr.direction === "LONG" ? "Buy CE" : "Buy PE"}</Badge></TableCell>
                    <TableCell>{hhmm(t(tr.signal_ts))} · lvl {price(tr.level)}</TableCell>
                    <TableCell className="text-muted-foreground text-right">{price(tr.exp_entry)}</TableCell>
                    <TableCell className="text-right">{hhmm(t(tr.entry_ts))} @ {price(tr.entry_price)}</TableCell>
                    <TableCell className="text-profit text-right">{price(tr.target)}</TableCell>
                    <TableCell className="text-loss text-right">{price(tr.stop)}</TableCell>
                    <TableCell className="text-muted-foreground">{hhmm(t(tr.exp_exit_ts))} {REASON[tr.exp_reason] ?? tr.exp_reason}</TableCell>
                    <TableCell>{hhmm(t(tr.exit_ts))} {REASON[tr.exit_reason] ?? tr.exit_reason} @ {price(tr.exit_price)}</TableCell>
                    <TableCell className="text-right"><span className={pnlClass(tr.exp_points)}>{pts(tr.exp_points)}</span> / <span className={pnlClass(tr.points)}>{pts(tr.points)}</span></TableCell>
                    <TableCell className="text-muted-foreground text-right">{tr.option} ₹{tr.premium_in}→₹{tr.premium_out}</TableCell>
                    <TableCell className={cn("text-right font-medium", pnlClass(tr.net))}>{signedInr(tr.net, 0)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
        )}
      </CardContent>
    </Card>
  )
}

/** The E1 · 5-minute test report: success %, options P&L, expected vs actual, per year / data set, and the chart. */
export function E1Report({ run, chart = true }: { run: RunDetail; chart?: boolean }) {
  const r = e1Report(run)
  if (!r) return null
  const s = r.totals
  const c = r.counts
  const days = Object.values(r.coverage).reduce((a, x) => a + x.days_traded, 0)
  const target = r.rules.target_mode === "nearer" ? `${r.rules.target_pts} pts or the next level, whichever is nearer` :
    r.rules.target_mode === "points" ? `${r.rules.target_pts} pts` : "the next level"
  return (
    <div className="flex flex-col gap-6">
      <KpiGrid>
        <Kpi label="Success (target reached)" value={pc(s.success_pct)}
          footer={`${(s.trades - (s.stops ?? 0) - (s.squareoffs ?? 0)).toLocaleString("en-IN")} targets of ${s.trades.toLocaleString("en-IN")} trades`}
          sub={`Expected ${pc(s.exp_success_pct)} if filled at the signal close`} />
        <Kpi label="Net P&L · 1 ATM option lot" value={signedInr(s.net, 0)} valueClass={pnlClass(s.net)}
          footer={`Gross ${signedInr(s.gross, 0)} · charges ${inrShort(s.charges)}`}
          sub={`${pc(s.win_pct)} of trades made money after charges`} />
        <Kpi label="Index points" value={pts(s.points)} valueClass={pnlClass(s.points)}
          footer={<>Expected <span className={pnlClass(s.exp_points)}>{pts(s.exp_points)}</span> pts</>}
          sub={`Entry ${s.avg_slip_pts?.toFixed(2)} pts worse than the signal close on average`} />
        <Kpi label="Trades" value={s.trades.toLocaleString("en-IN")}
          footer={`${days.toLocaleString("en-IN")} days traded · ${(s.trades / Math.max(days, 1)).toFixed(1)} a day`}
          sub={`${s.stops?.toLocaleString("en-IN")} stopped · ${s.squareoffs} squared off`} />
      </KpiGrid>

      <Card>
        <CardHeader>
          <CardTitle>E1 on 5-minute candles · how it was tested</CardTitle>
          <CardDescription>
            Starting line from the 09:15 / 09:16 one-minute candles (unchanged), levels every {r.rules.step} pts.
            Finance Trends E1 on each 5-minute candle: a green close crossing a level&apos;s +{r.rules.band} line buys a CE, a red close crossing
            the −{r.rules.band} line buys a PE. One trade at a time, no entries from {r.rules.entry_until}. Market order at the next 5-minute open;
            target {target} (wick touch); stop the signal candle&apos;s low / high (SL-M); square-off 15:20.
            Options modelled at ₹100 premium, delta 0.5, 65 qty, Zerodha charges, {r.rules.slippage_pct}% slippage per side.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Object.entries(r.coverage).map(([k, v]) => (
            <div key={k} className="rounded-lg border p-4 text-sm">
              <div className="font-medium">{r.sources[k]}</div>
              <div className="text-muted-foreground num mt-1">
                {v.first ? `${fmtDate(v.first)} → ${fmtDate(v.last!)}` : "no data in range"} · {v.days_5m} days of 5-min candles
              </div>
              <div className="num mt-2">{v.days_traded} days traded
                {v.no_1m > 0 && <span className="text-muted-foreground"> · {v.no_1m} skipped (no 1-min opening candles)</span>}
                {v.doji > 0 && <span className="text-muted-foreground"> · {v.doji} doji days</span>}
              </div>
            </div>
          ))}
          <div className="rounded-lg border p-4 text-sm">
            <div className="font-medium">Signals</div>
            <div className="num text-muted-foreground mt-1">{c.signals?.toLocaleString("en-IN")} E1 signals · {c.taken?.toLocaleString("en-IN")} traded</div>
            <div className="num mt-2 text-muted-foreground">
              {c.busy?.toLocaleString("en-IN")} while a trade was open · {c.late} after {r.rules.entry_until} · {c.no_room} where the next open was already past the target or stop
            </div>
          </div>
        </CardContent>
        <CardFooter className="text-muted-foreground text-sm">
          Same outcome (target vs stop) expected and actual in {pc(s.same_outcome_pct)} of trades; the gap in points is the fill at the next open, slippage and charges.
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Breakdown</CardTitle>
          <CardDescription>Success % = target reached before the stop. Expected = the same trade filled at the signal close with no slippage.</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="year">
            <TabsList>
              <TabsTrigger value="year">By year</TabsTrigger>
              <TabsTrigger value="source">By data set</TabsTrigger>
              <TabsTrigger value="side">By side</TabsTrigger>
            </TabsList>
            <TabsContent value="year" className="mt-4"><StatsTable rows={r.by_year} keyLabel="Year" /></TabsContent>
            <TabsContent value="source" className="mt-4"><StatsTable rows={r.by_source} keyLabel="Data set" /></TabsContent>
            <TabsContent value="side" className="mt-4"><StatsTable rows={r.by_side} keyLabel="Side" /></TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {chart && <TradeChart runId={run.id} />}
    </div>
  )
}
