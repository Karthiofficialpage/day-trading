"use client"

import { PredictionCard } from "@/components/perf/prediction-card"
import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { FlaskConical, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { E1Report, e1Report } from "@/components/e1/e1-report"
import { PerfViews } from "@/components/perf/perf-views"
import { RunPicker } from "@/components/run-picker"
import { GroupTable, RunHeader, RunKpis } from "@/components/run-summary"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type RunDetail, type RunListItem } from "@/lib/api"

function Results() {
  const params = useSearchParams()
  const router = useRouter()
  const [runs, setRuns] = React.useState<RunListItem[] | null>(null)
  const [run, setRun] = React.useState<RunDetail | null>(null)
  const id = params.get("run") ?? runs?.[0]?.id

  React.useEffect(() => {
    api<RunListItem[]>("/runs").then(setRuns).catch(() => setRuns([]))
  }, [])
  React.useEffect(() => {
    if (!id) return
    setRun(null)
    api<RunDetail>(`/runs/${id}`).then(setRun).catch((e) => toast.error(e.message))
  }, [id])

  const del = async () => {
    if (!run || !confirm("Delete this run?")) return
    await api(`/runs/${run.id}`, { method: "DELETE" })
    const left = (runs ?? []).filter((r) => r.id !== run.id)
    setRuns(left)
    router.replace(left[0] ? `/results?run=${left[0].id}` : "/results")
  }

  if (runs && !runs.length) {
    return (
      <div className="grid flex-1 place-items-center p-8">
        <Card className="max-w-md text-center">
          <CardHeader>
            <CardTitle>No backtests yet</CardTitle>
            <CardDescription>Run a strategy in the Lab, or save a replay session, to see Day / Week / Month / Year results here.</CardDescription>
          </CardHeader>
          <CardContent><Button asChild><Link href="/lab"><FlaskConical className="size-4" /> Open the Lab</Link></Button></CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Results</h1>
        {runs && <RunPicker runs={runs} value={id} onChange={(v) => router.replace(`/results?run=${v}`)} />}
        {run && <Button variant="ghost" size="icon" onClick={del}><Trash2 className="size-4" /></Button>}
      </div>
      {!run ? (
        <Skeleton className="h-[600px] w-full" />
      ) : (
        <>
          <RunHeader run={run} />
          <RunKpis run={run} />
          <PredictionCard summary={run.summary} />
          {e1Report(run) && <E1Report run={run} />}
          <Tabs defaultValue="calendar">
            <TabsList>
              <TabsTrigger value="calendar">Day · Week · Month · Year</TabsTrigger>
              <TabsTrigger value="breakdown">Breakdown</TabsTrigger>
            </TabsList>
            <TabsContent value="calendar" className="mt-4"><PerfViews run={run} /></TabsContent>
            <TabsContent value="breakdown" className="mt-4 grid gap-4 lg:grid-cols-2">
              <GroupTable title="By session" keyLabel="Session" rows={run.groups.session_label} />
              <GroupTable title="By symbol" keyLabel="Symbol" rows={run.groups.symbol} />
              <GroupTable title="By direction" keyLabel="Direction" rows={run.groups.direction} />
              <GroupTable title="By exit reason" keyLabel="Exit" rows={run.groups.exit_reason} />
              <GroupTable title="By entry hour" keyLabel="Hour" rows={run.groups.hour} />
              <GroupTable title="By weekday" keyLabel="Weekday" rows={run.groups.weekday} />
              <GroupTable title="By month" keyLabel="Month" rows={run.groups.month} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  )
}

export default function Page() {
  return <React.Suspense><Results /></React.Suspense>
}
