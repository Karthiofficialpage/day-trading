"use client"

import * as React from "react"
import { CheckCircle2, CircleDashed, FileUp, FolderOpen, RefreshCw } from "lucide-react"
import { toast } from "sonner"

import { Kpi, KpiGrid, TableFrame } from "@/components/perf/kpi"
import { heat } from "@/components/perf/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, ENGINE, waitJob, type Job } from "@/lib/api"
import { fmtDate, integer } from "@/lib/format"
import { refreshInstruments } from "@/lib/use-instruments"
import { cn } from "@/lib/utils"

type FileRow = { file: string; symbol: string | null; size: number; modified: number; imported: boolean; rows: number | null }
type Status = { symbols: { symbol: string; first: string | null; last: string | null; days: number; full_days: number; bars: number }[]; files: FileRow[] }
type Coverage = { days: Record<string, number>; gaps: { missing: string[]; partial: Record<string, number>; special_sessions: string[] } }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function DataPage() {
  const [status, setStatus] = React.useState<Status | null>(null)
  const [cov, setCov] = React.useState<Coverage | null>(null)
  const [job, setJob] = React.useState<Job | null>(null)
  const [file, setFile] = React.useState<File | null>(null)

  const load = React.useCallback(async () => {
    try {
      const s = await api<Status>("/data/status")
      setStatus(s)
      const last = s.symbols[0]?.last
      if (last) setCov(await api<Coverage>(`/data/coverage/NIFTY?start=${last.slice(0, 4)}-01-01&end=${last}`))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }, [])
  React.useEffect(() => { load() }, [load])

  const reimport = async (force: boolean) => {
    try {
      const { job: id } = await api<{ job: string }>("/data/import", { method: "POST", json: { force } })
      const r = await waitJob<Record<string, number>>(id, setJob)
      const n = Object.values(r).reduce((a, b) => a + b, 0)
      toast.success(n ? `Imported ${integer(n)} bars` : "Everything is already up to date")
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Import failed")
    } finally {
      setJob(null)
      refreshInstruments()
      load()
    }
  }

  const upload = async () => {
    if (!file) return
    const fd = new FormData()
    fd.append("symbol", "NIFTY")
    fd.append("file", file)
    const r = await fetch(`${ENGINE}/data/import-csv`, { method: "POST", body: fd })
    const b = await r.json()
    if (r.ok) toast.success(`Imported ${integer(b.rows)} NIFTY bars`)
    else toast.error(b.detail)
    refreshInstruments()
    load()
  }

  const s = status?.symbols.find((x) => x.symbol === "NIFTY")
  const year = s?.last?.slice(0, 4)
  const days = cov?.days ?? {}
  const missing = cov?.gaps.missing ?? []
  const partial = Object.keys(cov?.gaps.partial ?? {})

  return (
    <div className="@container/main mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 lg:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Market data</h1>
        <p className="text-muted-foreground">NIFTY 50 one-minute bars from CSV files in the <code className="bg-muted rounded px-1 py-0.5 text-sm">data/</code> folder. No APIs.</p>
      </div>

      <KpiGrid>
        <Kpi label="Bars stored" value={integer(s?.bars)} footer="NIFTY 50 · 1-minute" sub="IST, 09:15 – 15:30" />
        <Kpi label="From" value={s?.first ? fmtDate(s.first, { month: "short", year: "numeric" }) : "—"} footer={s?.first ?? "No data yet"} sub="first trading day" />
        <Kpi label="To" value={s?.last ? fmtDate(s.last, { day: "numeric", month: "short" }) : "—"} footer={s?.last ?? ""} sub="last trading day" />
        <Kpi label="Trading days" value={integer(s?.days)} footer={`${integer(s?.full_days)} complete days`} sub="375 bars = complete day" />
      </KpiGrid>

      {job && (
        <Card>
          <CardHeader><CardTitle>{job.label}</CardTitle><CardDescription>{job.message}</CardDescription></CardHeader>
          <CardContent><Progress value={job.progress * 100} /></CardContent>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card>
          <CardHeader>
            <CardTitle>CSV files</CardTitle>
            <CardDescription>New or changed files are imported automatically when the engine starts</CardDescription>
            <CardAction className="flex gap-2">
              <Button variant="outline" size="sm" disabled={!!job} onClick={() => reimport(false)}><RefreshCw /> Import new</Button>
              <Button variant="ghost" size="sm" disabled={!!job} onClick={() => reimport(true)}>Re-import all</Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <TableFrame>
              <Table className="num">
                <TableHeader>
                  <TableRow><TableHead>File</TableHead><TableHead>Instrument</TableHead><TableHead className="text-right">Size</TableHead><TableHead className="text-right">Bars</TableHead><TableHead>Status</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {(status?.files ?? []).map((f) => (
                    <TableRow key={f.file}>
                      <TableCell className="font-medium">{f.file}</TableCell>
                      <TableCell>{f.symbol ? <Badge variant="secondary">{f.symbol === "NIFTY" ? "NIFTY 50" : f.symbol}</Badge> : <span className="text-muted-foreground">not recognised</span>}</TableCell>
                      <TableCell className="text-right">{(f.size / 1e6).toFixed(1)} MB</TableCell>
                      <TableCell className="text-right">{integer(f.rows)}</TableCell>
                      <TableCell>
                        {f.imported ? (
                          <Badge variant="outline" className="text-profit"><CheckCircle2 /> Imported</Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground"><CircleDashed /> Pending</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!status?.files.length && (
                    <TableRow><TableCell colSpan={5} className="text-muted-foreground h-24 text-center">No CSV in data/ yet. Add e.g. <code>NIFTY 50_minute.csv</code>.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableFrame>
          </CardContent>
          <CardFooter className="text-muted-foreground gap-2 text-sm">
            <FolderOpen className="size-4" /> Name files after the instrument (<code>NIFTY 50_*.csv</code>). Columns: date, open, high, low, close, volume.
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Upload a CSV</CardTitle>
            <CardDescription>Replaces the stored NIFTY 50 bars with this file</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="csv">File</Label>
            <Input id="csv" type="file" accept=".csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </CardContent>
          <CardFooter>
            <Button className="w-full" disabled={!file} onClick={upload}><FileUp /> Import</Button>
          </CardFooter>
        </Card>
      </div>

      {year && (
        <Card>
          <CardHeader>
            <CardTitle>{year} coverage</CardTitle>
            <CardDescription>Each square is a trading day. Green = complete, dark = partial day, faded = missing.</CardDescription>
            <CardAction className="flex gap-2">
              <Badge variant="outline" className="num">{missing.length} missing</Badge>
              <Badge variant="outline" className="num">{partial.length} partial</Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-6 md:grid-cols-4 xl:grid-cols-6">
            {MONTHS.map((m, i) => {
              const first = new Date(+year, i, 1)
              const n = new Date(+year, i + 1, 0).getDate()
              const lead = (first.getDay() + 6) % 7
              return (
                <div key={m} className="space-y-2">
                  <div className="text-sm font-medium">{m}</div>
                  <div className="grid gap-1" style={{ gridTemplateColumns: "repeat(7, 0.875rem)" }}>
                    {Array.from({ length: lead }).map((_, k) => <span key={`l${k}`} className="block size-3.5" />)}
                    {Array.from({ length: n }).map((_, k) => {
                      const d = new Date(+year, i, k + 1)
                      const iso = `${year}-${String(i + 1).padStart(2, "0")}-${String(k + 1).padStart(2, "0")}`
                      const wk = d.getDay() === 0 || d.getDay() === 6
                      const c = days[iso]
                      const miss = missing.includes(iso)
                      return (
                        <Tooltip key={iso}>
                          <TooltipTrigger asChild>
                            <span
                              className={cn("block size-3.5 rounded-[3px]", !c && (wk ? "bg-transparent" : miss ? "bg-muted" : "bg-muted/40"))}
                              style={{ background: c ? (c >= 370 ? heat(1, 1) : "color-mix(in oklch, var(--chart-4) 80%, transparent)") : undefined }}
                            />
                          </TooltipTrigger>
                          <TooltipContent className="num">{fmtDate(iso, { weekday: "short", day: "numeric", month: "short" })}: {c ? `${c} bars` : wk ? "weekend" : miss ? "missing" : "holiday / no session"}</TooltipContent>
                        </Tooltip>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}
      <p className="text-muted-foreground text-center text-xs">
        Charts by{" "}
        <a className="underline underline-offset-4" href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™
        </a>{" "}
        (Apache-2.0).
      </p>
    </div>
  )
}

export default function Page() {
  return (
    <React.Suspense>
      <DataPage />
    </React.Suspense>
  )
}
