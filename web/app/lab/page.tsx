"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Info, Play, RotateCcw } from "lucide-react"
import { toast } from "sonner"

import { DateRange } from "@/components/date-picker"
import { TableFrame } from "@/components/perf/kpi"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, waitJob, type Job, type Param, type RunListItem, type StrategyInfo } from "@/lib/api"
import { isoDate, pct, pnlClass, signedInr } from "@/lib/format"
import { DEFAULT_SESSIONS } from "@/lib/sessions"
import { cn } from "@/lib/utils"

const SESSION_PRESETS: Record<string, string> = {
  two: DEFAULT_SESSIONS,
  full: "all",
  morning: "09:15-11:15",
  afternoon: "12:15-14:15",
  custom: "",
}

type LabForm = {
  symbols: string[]; strategy: string; params: Record<string, number | string | boolean>; timeframe: string
  start: string; end: string; sessions: string; capital: number; sizing: string; sizing_value: number
  product: string; slippage_pct: number; flat_at_session_end: boolean; name: string; contract: "FUT" | "UNITS" | "OPT"
  bars: "1m" | "5m"
}

function Field({ label, children, hint }: { label: React.ReactNode; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
    </div>
  )
}

function ParamInput({ p, value, onChange }: { p: Param; value: unknown; onChange: (v: number | string | boolean) => void }) {
  if (p.options)
    return (
      <Select value={String(value)} onValueChange={onChange}>
        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{p.options.map((o) => <SelectItem key={o} value={o}>{p.labels?.[o] ?? o}</SelectItem>)}</SelectContent>
      </Select>
    )
  if (typeof p.default === "boolean") return <Switch checked={!!value} onCheckedChange={onChange} />
  if (typeof p.default === "string") return <Input value={String(value)} onChange={(e) => onChange(e.target.value)} />
  return <Input className="num" type="number" min={p.min} max={p.max} step={p.step} value={String(value)} onChange={(e) => onChange(+e.target.value)} />
}

/** Strategy params in their groups (from the engine), each group folding open; ungrouped params in one list. */
function RuleGroups({ params, value, changed, onChange }: {
  params: Param[]; value: (name: string) => unknown; changed: (name: string) => boolean
  onChange: (name: string, v: number | string | boolean) => void
}) {
  const groups: [string, Param[]][] = []
  for (const p of params) {
    const g = p.group ?? "Rules"
    const hit = groups.find((x) => x[0] === g)
    if (hit) hit[1].push(p)
    else groups.push([g, [p]])
  }
  const field = (p: Param) => (
    <Field key={p.name} label={p.label} hint={p.hint}>
      <ParamInput p={p} value={value(p.name)} onChange={(v) => onChange(p.name, v)} />
    </Field>
  )
  if (groups.length === 1) return <div className="grid gap-6 sm:grid-cols-2">{groups[0][1].map(field)}</div>
  return (
    <Accordion type="multiple" defaultValue={groups.slice(0, 2).map((g) => g[0])}>
      {groups.map(([g, ps]) => {
        const n = ps.filter((p) => changed(p.name)).length
        return (
          <AccordionItem key={g} value={g}>
            <AccordionTrigger className="px-4">
              <span className="flex items-center gap-2">{g}
                <Badge variant="secondary" className="num">{ps.length}</Badge>
                {n > 0 && <Badge className="num">{n} changed</Badge>}
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4">
              <div className="grid gap-6 pt-2 sm:grid-cols-2">{ps.map(field)}</div>
            </AccordionContent>
          </AccordionItem>
        )
      })}
    </Accordion>
  )
}

function Lab() {
  const router = useRouter()
  const [strategies, setStrategies] = React.useState<StrategyInfo[]>([])
  const [runs, setRuns] = React.useState<RunListItem[]>([])
  const [days, setDays] = React.useState<string[]>([])
  const [job, setJob] = React.useState<Job | null>(null)
  const [preset, setPreset] = React.useState("two")
  const [f, setF] = React.useState<LabForm>({
    symbols: ["NIFTY"], strategy: "orb", params: {}, timeframe: "5m",
    start: "2026-01-01", end: isoDate(new Date()), sessions: DEFAULT_SESSIONS, capital: 500000,
    sizing: "fixed_qty", sizing_value: 1, product: "MIS", slippage_pct: 0.01, flat_at_session_end: true, name: "", contract: "OPT", bars: "1m",
  })
  const set = <K extends keyof LabForm>(k: K, v: LabForm[K]) => setF((x) => ({ ...x, [k]: v }))

  const wanted = useSearchParams().get("strategy")
  React.useEffect(() => {
    api<StrategyInfo[]>("/strategies").then((list) => {
      setStrategies(list)
      const w = list.find((x) => x.key === wanted)
      if (w) setF((x) => ({ ...x, strategy: w.key, params: {}, timeframe: w.default_timeframe, sessions: w.key === "opening_lines" ? "" : w.key === "e1_5m" ? "all" : x.sessions,
        ...(w.key === "e1_5m" ? { start: "2015-01-01", sizing: "fixed_qty", sizing_value: 1, name: x.name || "E1 · 5-min candles" } : {}) }))
    })
    api<RunListItem[]>("/runs").then(setRuns).catch(() => {})
    api<string[]>("/data/days?symbol=NIFTY").then((d) => {
      setDays(d)
      if (d.length) setF((x) => ({ ...x, end: d[d.length - 1] }))
    }).catch(() => {})
  }, [wanted])

  const strat = strategies.find((s) => s.key === f.strategy)
  const param = (name: string) => f.params[name] ?? strat?.params.find((p) => p.name === name)?.default
  const busy = !!job && job.status !== "error" && job.status !== "done"

  const run = async () => {
    try {
      const { job: id } = await api<{ job: string }>("/backtest", { method: "POST", json: f })
      const rid = await waitJob<string>(id, setJob)
      toast.success("Backtest finished")
      router.push(`/results?run=${rid}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Backtest failed")
      setJob(null)
    }
  }

  const range = (k: string) => {
    if (!days.length) return
    const last = days[days.length - 1]
    if (k === "all") return setF((x) => ({ ...x, start: days[0], end: last }))
    if (k === "ytd") return setF((x) => ({ ...x, start: `${last.slice(0, 4)}-01-01`, end: last }))
    const d = new Date(last)
    d.setMonth(d.getMonth() - ({ "1m": 1, "3m": 3, "1y": 12 }[k] ?? 1))
    setF((x) => ({ ...x, start: isoDate(d), end: last }))
  }

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Strategy lab</h1>
          <p className="text-muted-foreground">Backtest on NIFTY 50 through the simulated broker: Kite-style orders, MIS square-off and Zerodha charges in ₹.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Strategy</CardTitle>
            <CardDescription>{strat?.description ?? "Choose what decides entries"}</CardDescription>
            <CardAction><Badge variant="secondary">NIFTY 50 · FUT lot 65</Badge></CardAction>
          </CardHeader>
          <CardContent className="grid gap-6 sm:grid-cols-2">
            <Field label="Strategy">
              <Select value={f.strategy} onValueChange={(v) => setF((x) => ({ ...x, strategy: v, params: {}, timeframe: strategies.find((s) => s.key === v)?.default_timeframe ?? x.timeframe,
                ...(v === "e1_5m" ? { start: "2015-01-01", end: days[days.length - 1] ?? x.end, sessions: "all", contract: "OPT" as const, sizing: "fixed_qty", sizing_value: 1, name: x.name || "E1 · 5-min candles" } : {}) }))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{strategies.map((s) => <SelectItem key={s.key} value={s.key}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {f.strategy !== "e1_5m" && <>
            <Field label="Data" hint={f.bars === "5m" ? "TradingView 5-minute bars (18 May – 4 Dec 2026). Rules read 5-minute or larger candles." : "Our 1-minute store (2015 → today, gap mid-May to late Oct 2026)."}>
              <Select value={f.bars} onValueChange={(v) => set("bars", v as LabForm["bars"])}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1m">1-minute bars</SelectItem>
                  <SelectItem value="5m">5-minute bars (TradingView)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Timeframe">
              <Select value={f.timeframe} onValueChange={(v) => set("timeframe", v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{["1m", "3m", "5m", "10m", "15m", "30m", "1h"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            </>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Period &amp; sessions</CardTitle>
            <CardDescription>{days.length ? `Data available ${days[0]} → ${days[days.length - 1]}` : "Loading data range…"}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <Field label="Date range">
              <ToggleGroup type="single" variant="outline" onValueChange={(v) => v && range(v)} className="w-full">
                {[["1m", "1 month"], ["3m", "3 months"], ["ytd", "This year"], ["1y", "1 year"], ["all", "All"]].map(([k, l]) => (
                  <ToggleGroupItem key={k} value={k} className="flex-1">{l}</ToggleGroupItem>
                ))}
              </ToggleGroup>
              <DateRange start={f.start} end={f.end} onChange={(s, e) => setF((x) => ({ ...x, start: s, end: e }))} enabled={days} />
            </Field>
            <Field label="Trading sessions">
              <ToggleGroup type="single" variant="outline" value={preset} className="w-full"
                onValueChange={(v) => { if (!v) return; setPreset(v); if (v !== "custom") set("sessions", SESSION_PRESETS[v]) }}>
                <ToggleGroupItem value="two" className="flex-1">2 sessions</ToggleGroupItem>
                <ToggleGroupItem value="full" className="flex-1">Full day</ToggleGroupItem>
                <ToggleGroupItem value="morning" className="flex-1">Morning</ToggleGroupItem>
                <ToggleGroupItem value="afternoon" className="flex-1">Afternoon</ToggleGroupItem>
                <ToggleGroupItem value="custom" className="flex-1">Custom</ToggleGroupItem>
              </ToggleGroup>
              <Input className="num" value={f.sessions} disabled={preset !== "custom"} onChange={(e) => set("sessions", e.target.value)} placeholder="09:15-11:15,12:15-14:15" />
            </Field>
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label>Exit at session end</Label>
                <p className="text-muted-foreground text-sm">Close open trades when a session window ends</p>
              </div>
              <Switch checked={f.flat_at_session_end} onCheckedChange={(v) => set("flat_at_session_end", v)} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Capital &amp; sizing</CardTitle>
            <CardDescription>
              {f.contract === "FUT" ? "1 NIFTY futures lot (65) needs about ₹2 lakh margin, ₹65 a point." : f.contract === "OPT" ? "ATM options bought: 65 qty a lot at a modelled ₹100 premium = ₹6,500 a lot, ₹32.5 a point (delta 0.5)." : "Small size: single units at the index price, 20% margin (about ₹5,200 a unit), ₹1 a point per unit."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 sm:grid-cols-3">
            <Field label="Trade as">
              <Select value={f.contract} onValueChange={(v) => setF((x) => ({ ...x, contract: v as LabForm["contract"] }))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="OPT">ATM options · 65 qty</SelectItem>
                  <SelectItem value="UNITS">Small size · units</SelectItem>
                  <SelectItem value="FUT">Futures · lot 65</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Capital (₹)"><Input className="num" type="number" value={f.capital} onChange={(e) => set("capital", +e.target.value)} /></Field>
            <Field label="Position size">
              <Select value={f.sizing} onValueChange={(v) => set("sizing", v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="fixed_qty">{f.contract !== "UNITS" ? "Fixed lots" : "Fixed units"}</SelectItem>
                  <SelectItem value="risk_pct">Risk % per trade</SelectItem>
                  <SelectItem value="capital_pct">% capital as margin</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={f.sizing === "risk_pct" ? "Risk %" : f.sizing === "fixed_qty" ? (f.contract !== "UNITS" ? "Lots" : "Units") : "Margin %"}>
              <Input className="num" type="number" step="0.1" value={f.sizing_value} onChange={(e) => set("sizing_value", +e.target.value)} />
            </Field>
            <Field label="Product">
              <Select value={f.product} onValueChange={(v) => set("product", v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="MIS">MIS · intraday</SelectItem>
                  <SelectItem value="NRML">NRML · carry</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={<span className="flex items-center gap-1">Slippage %
              <Tooltip><TooltipTrigger asChild><Info className="size-3.5" /></TooltipTrigger><TooltipContent>Applied to market and stop-market fills, per side</TooltipContent></Tooltip></span>}>
              <Input className="num" type="number" step="0.005" value={f.slippage_pct} onChange={(e) => set("slippage_pct", +e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        {strat && (
          <Card>
            <CardHeader>
              <CardTitle>Entry &amp; exit rules</CardTitle>
              <CardDescription>Stops, targets and trailing are executed by the simulated broker</CardDescription>
              {Object.keys(f.params).length > 0 && (
                <CardAction><Button size="sm" variant="outline" onClick={() => set("params", {})}><RotateCcw /> Defaults</Button></CardAction>
              )}
            </CardHeader>
            <CardContent>
              <RuleGroups params={strat.params} value={param} changed={(n) => f.params[n] !== undefined && f.params[n] !== strat.params.find((p) => p.name === n)?.default}
                onChange={(n, v) => set("params", { ...f.params, [n]: v })} />
            </CardContent>
            <CardFooter className="flex-col items-stretch gap-4 border-t">
              <Field label="Run name (optional)">
                <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. ORB 15m, two sessions" />
              </Field>
              {busy && (
                <div className="space-y-2">
                  <Progress value={(job?.progress ?? 0) * 100} />
                  <p className="num text-muted-foreground text-sm">Simulating {job?.message}</p>
                </div>
              )}
              <Button size="lg" onClick={run} disabled={busy}><Play /> Run backtest</Button>
            </CardFooter>
          </Card>
        )}
      </div>

      <Card className="h-fit xl:sticky xl:top-20">
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>Click a run to open its results</CardDescription>
          <CardAction><Button size="sm" variant="outline" asChild><Link href="/compare">Compare</Link></Button></CardAction>
        </CardHeader>
        <CardContent>
          <TableFrame>
            <Table className="num">
              <TableHeader>
                <TableRow>
                  <TableHead>Run</TableHead><TableHead className="text-right">Trades</TableHead>
                  <TableHead className="text-right">Return</TableHead><TableHead className="text-right">Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => router.push(`/results?run=${r.id}`)}>
                    <TableCell className="whitespace-normal">
                      <div className="font-medium">{r.name || r.strategy}</div>
                      <div className="text-muted-foreground text-sm">{r.start} → {r.end} · {r.timeframe} · {r.sessions === "all" ? "full day" : r.sessions}</div>
                    </TableCell>
                    <TableCell className="text-right">{r.summary.trades}</TableCell>
                    <TableCell className={cn("text-right", pnlClass(r.summary.return_pct))}>{pct(r.summary.return_pct)}</TableCell>
                    <TableCell className={cn("text-right font-medium", pnlClass(r.summary.net))}>{signedInr(r.summary.net, 0)}</TableCell>
                  </TableRow>
                ))}
                {!runs.length && <TableRow><TableCell colSpan={4} className="text-muted-foreground h-24 text-center">No runs yet.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableFrame>
        </CardContent>
      </Card>
    </div>
  )
}

export default function Page() {
  return (
    <React.Suspense>
      <Lab />
    </React.Suspense>
  )
}
