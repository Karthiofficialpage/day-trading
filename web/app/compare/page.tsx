"use client"

import * as React from "react"
import Link from "next/link"
import { Layers, Play } from "lucide-react"
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts"
import { toast } from "sonner"

import { RunPicker } from "@/components/run-picker"
import { TableFrame } from "@/components/perf/kpi"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, ApiError, waitJob, type DailyRow, type Job, type RunDetail, type RunListItem } from "@/lib/api"
import { fmtDate, inr, pct, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--buy)", "var(--sell)", "var(--profit)"]

const METRICS: [string, (r: RunListItem) => React.ReactNode, (r: RunListItem) => number | null][] = [
  ["Net P&L", (r) => signedInr(r.summary.net, 0), (r) => r.summary.net],
  ["Return", (r) => pct(r.summary.return_pct), (r) => r.summary.return_pct],
  ["Trades", (r) => r.summary.trades, () => null],
  ["Win rate", (r) => (r.summary.win_rate != null ? `${r.summary.win_rate.toFixed(1)}%` : "—"), (r) => r.summary.win_rate],
  ["Profit factor", (r) => r.summary.profit_factor?.toFixed(2) ?? "—", (r) => r.summary.profit_factor],
  ["Expectancy / trade", (r) => signedInr(r.summary.expectancy ?? null, 0), (r) => r.summary.expectancy ?? null],
  ["Max drawdown", (r) => signedInr(r.summary.max_drawdown, 0), (r) => r.summary.max_drawdown],
  ["Charges", (r) => inr(r.summary.charges, 0), (r) => (r.summary.charges != null ? -r.summary.charges : null)],
  ["Green / red days", (r) => `${r.summary.green_days ?? 0} / ${r.summary.red_days ?? 0}`, () => null],
  ["Sharpe", (r) => r.summary.sharpe?.toFixed(2) ?? "—", (r) => r.summary.sharpe ?? null],
]

const SWEEPABLE = [
  { key: "sessions", label: "Sessions", example: "09:15-11:15,12:15-14:15 | all | 09:15-11:15 | 12:15-14:15" },
  { key: "timeframe", label: "Timeframe", example: "3m | 5m | 15m" },
  { key: "strategy", label: "Strategy", example: "orb | vwap_pullback | ema_cross | supertrend | rsi_reversion" },
  { key: "target_r", label: "Target (R)", example: "1 | 1.5 | 2 | 3" },
  { key: "stop_atr", label: "Stop (ATR ×)", example: "1 | 1.5 | 2" },
  { key: "or_minutes", label: "Opening range minutes (ORB)", example: "5 | 15 | 30" },
  { key: "sizing_value", label: "Risk % / size", example: "0.5 | 1 | 2" },
]

export default function Compare() {
  const [runs, setRuns] = React.useState<RunListItem[]>([])
  const [sel, setSel] = React.useState<string[]>([])
  const [curves, setCurves] = React.useState<Record<string, DailyRow[]>>({})
  const [base, setBase] = React.useState<string>()
  const [param, setParam] = React.useState("sessions")
  const [values, setValues] = React.useState(SWEEPABLE[0].example)
  const [job, setJob] = React.useState<Job | null>(null)

  const load = React.useCallback(() => api<RunListItem[]>("/runs").then((r) => {
    setRuns(r)
    setSel((s) => (s.length ? s : r.slice(0, 3).map((x) => x.id)))
    setBase((b) => b ?? r[0]?.id)
  }), [])
  React.useEffect(() => { load().catch(() => {}) }, [load])

  React.useEffect(() => {
    sel.filter((id) => !curves[id]).forEach((id) => api<DailyRow[]>(`/runs/${id}/daily`).then((d) => setCurves((c) => ({ ...c, [id]: d }))))
  }, [sel, curves])

  const chosen = runs.filter((r) => sel.includes(r.id))
  const label = (r: RunListItem) => r.name || `${r.strategy} · ${r.timeframe} · ${r.sessions === "all" ? "full day" : r.sessions}`
  const config = Object.fromEntries(chosen.map((r, i) => [r.id, { label: label(r), color: COLORS[i % COLORS.length] }])) satisfies ChartConfig
  // merge: cumulative return % by date per run
  const allDates = Array.from(new Set(chosen.flatMap((r) => (curves[r.id] ?? []).map((d) => d.date)))).sort()
  const series = allDates.map((date) => {
    const row: Record<string, number | string> = { date }
    for (const r of chosen) {
      const d = curves[r.id]
      if (!d) continue
      const upto = d.filter((x) => x.date <= date)
      if (upto.length) row[r.id] = +(((upto.at(-1)!.end_equity - r.capital) / r.capital) * 100).toFixed(2)
    }
    return row
  })

  const sweep = async () => {
    try {
      const b = await api<RunDetail>(`/runs/${base}`)
      const vals = values.split("|").map((v) => v.trim()).filter(Boolean).map((v) => (isNaN(+v) || param === "sessions" || param === "timeframe" || param === "strategy" ? v : +v))
      const c = b.config
      const { job: id } = await api<{ job: string }>("/sweep", {
        method: "POST",
        json: { base: { ...c, params: c.params, name: c.name || b.strategy.name }, param, values: vals },
      })
      const ids = await waitJob<string[]>(id, setJob)
      await load()
      setSel(ids)
      toast.success(`Sweep finished: ${ids.length} runs`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Sweep failed")
    } finally {
      setJob(null)
    }
  }

  const best = (fn: (r: RunListItem) => number | null) => {
    const vals = chosen.map(fn).filter((v): v is number => v != null)
    return vals.length ? Math.max(...vals) : null
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Compare strategies</h1>
        <p className="text-muted-foreground text-sm">Pick runs to compare side by side, or sweep one setting to see how a strategy reacts.</p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card>
          <CardHeader>
            <CardTitle>Cumulative return (%)</CardTitle>
            <CardDescription>Each run normalised to its own starting capital</CardDescription>
          </CardHeader>
          <CardContent className="px-2 sm:px-6">
            {chosen.length ? (
              <ChartContainer config={config} className="h-[320px] w-full">
                <LineChart data={series} margin={{ left: 4, right: 12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={11} minTickGap={40} tickFormatter={(d) => fmtDate(d, { day: "numeric", month: "short" })} />
                  <YAxis tickLine={false} axisLine={false} width={48} fontSize={11} tickFormatter={(v) => `${v}%`} />
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <ChartTooltip content={<ChartTooltipContent labelFormatter={(d) => fmtDate(String(d))} formatter={(v, n) => <span className="num">{config[n as string]?.label}: {pct(Number(v))}</span>} />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  {chosen.map((r) => <Line key={r.id} dataKey={r.id} stroke={`var(--color-${r.id})`} dot={false} strokeWidth={2} connectNulls type="monotone" />)}
                </LineChart>
              </ChartContainer>
            ) : <p className="text-muted-foreground p-10 text-center text-sm">Select runs below.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Layers className="size-4" /> Parameter sweep</CardTitle>
            <CardDescription>Re-run a backtest once per value. Each value becomes its own run.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Base run</Label>
              {runs.length ? <RunPicker runs={runs} value={base} onChange={setBase} /> : <p className="text-muted-foreground text-xs">Run a backtest in the <Link className="underline" href="/lab">Lab</Link> first.</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Vary</Label>
              <Select value={param} onValueChange={(v) => { setParam(v); setValues(SWEEPABLE.find((s) => s.key === v)!.example) }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{SWEEPABLE.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Values (separate with |)</Label>
              <Input className="num" value={values} onChange={(e) => setValues(e.target.value)} />
            </div>
          </CardContent>
          <CardFooter className="flex-col items-stretch gap-2">
            {job && <><Progress value={job.progress * 100} /><p className="num text-muted-foreground text-xs">{job.message}</p></>}
            <Button onClick={sweep} disabled={!base || !!job}><Play className="size-4" /> Run sweep</Button>
          </CardFooter>
        </Card>
      </div>

      {chosen.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Side by side</CardTitle></CardHeader>
          <CardContent>
            <TableFrame>
            <Table className="num">
              <TableHeader>
                <TableRow>
                  <TableHead>Metric</TableHead>
                  {chosen.map((r, i) => (
                    <TableHead key={r.id} className="text-right">
                      <span className="mr-1 inline-block size-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                      {label(r)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {METRICS.map(([name, show, val]) => {
                  const b = best(val)
                  return (
                    <TableRow key={name}>
                      <TableCell className="text-muted-foreground">{name}</TableCell>
                      {chosen.map((r) => (
                        <TableCell key={r.id} className={cn("text-right", b != null && val(r) === b && chosen.length > 1 && "bg-profit-muted font-semibold")}>{show(r)}</TableCell>
                      ))}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </TableFrame>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>All runs</CardTitle></CardHeader>
        <CardContent>
          <TableFrame>
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" /><TableHead>Run</TableHead><TableHead>Sessions</TableHead><TableHead>Period</TableHead>
                <TableHead className="text-right">Trades</TableHead><TableHead className="text-right">Return</TableHead><TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><Checkbox checked={sel.includes(r.id)} onCheckedChange={(c) => setSel((s) => (c ? [...s, r.id] : s.filter((x) => x !== r.id)))} /></TableCell>
                  <TableCell className="font-medium"><Link href={`/results?run=${r.id}`} className="hover:underline">{label(r)}</Link>{r.synthetic && <Badge variant="outline" className="ml-1 border-amber-500/50 text-[9px] text-amber-600">SIM</Badge>}</TableCell>
                  <TableCell>{r.sessions} · {r.timeframe}</TableCell>
                  <TableCell>{r.start} → {r.end}</TableCell>
                  <TableCell className="text-right">{r.summary.trades}</TableCell>
                  <TableCell className={cn("text-right", pnlClass(r.summary.return_pct))}>{pct(r.summary.return_pct)}</TableCell>
                  <TableCell className={cn("text-right font-medium", pnlClass(r.summary.net))}>{signedInr(r.summary.net, 0)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
        </CardContent>
      </Card>
    </div>
  )
}
