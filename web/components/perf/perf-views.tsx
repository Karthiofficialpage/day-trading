"use client"

import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

import { DatePicker } from "@/components/date-picker"
import { DayView } from "@/components/perf/day-view"
import { addDays, addMonths, filterDaily, mondayOf, sessionKeys, type DayStat } from "@/components/perf/utils"
import { MonthView } from "@/components/perf/month-view"
import { WeekView } from "@/components/perf/week-view"
import { YearView } from "@/components/perf/year-view"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, type DailyRow, type RunDetail } from "@/lib/api"
import { fmtDate } from "@/lib/format"

type View = "day" | "week" | "month" | "year"

export function PerfViews({ run, initialView = "month" }: { run: RunDetail; initialView?: View }) {
  const [rows, setRows] = React.useState<DailyRow[] | null>(null)
  const [holidays, setHolidays] = React.useState<Record<string, string>>({})
  const [view, setView] = React.useState<View>(initialView)
  const [date, setDate] = React.useState<string>("")
  const [session, setSession] = React.useState("all")

  React.useEffect(() => {
    setRows(null)
    api<DailyRow[]>(`/runs/${run.id}/daily`).then((r) => {
      setRows(r)
      setDate(r.at(-1)?.date ?? run.config.start)
    })
    api<{ holidays: Record<string, string> }>("/calendar").then((c) => setHolidays(c.holidays)).catch(() => {})
  }, [run.id, run.config.start])

  const sessions = React.useMemo(() => (rows ? sessionKeys(rows) : []), [rows])
  const stats = React.useMemo(() => (rows ? filterDaily(rows, session) : []), [rows, session])
  const byDate = React.useMemo(() => new Map<string, DayStat>(stats.map((s) => [s.date, s])), [stats])
  const allDates = React.useMemo(() => stats.map((s) => s.date), [stats])

  if (!rows) return <Skeleton className="h-[600px] w-full" />
  if (!rows.length) return <p className="text-muted-foreground p-8 text-center text-sm">This run has no trading days.</p>

  const capital = run.config.capital
  const equityBefore = (d: string) => capital + stats.filter((s) => s.date < d).reduce((a, s) => a + s.net, 0)

  const step = (dir: 1 | -1) => {
    if (view === "day") {
      const i = allDates.indexOf(date)
      const j = i < 0 ? allDates.findIndex((x) => x > date) : i + dir
      if (allDates[j]) setDate(allDates[j])
    } else if (view === "week") setDate(addDays(mondayOf(date), 7 * dir))
    else if (view === "month") setDate(addMonths(date, dir))
    else setDate(`${+date.slice(0, 4) + dir}-01-01`)
  }

  const monday = mondayOf(date)
  const title =
    view === "day" ? fmtDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) :
    view === "week" ? `Week of ${fmtDate(monday, { day: "numeric", month: "short", year: "numeric" })}` :
    view === "month" ? fmtDate(date, { month: "long", year: "numeric" }) : date.slice(0, 4)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            <TabsTrigger value="day">Day</TabsTrigger>
            <TabsTrigger value="week">Week</TabsTrigger>
            <TabsTrigger value="month">Month</TabsTrigger>
            <TabsTrigger value="year">Year</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="size-9" onClick={() => step(-1)}><ChevronLeft className="size-4" /></Button>
          <Button variant="outline" size="icon" className="size-9" onClick={() => step(1)}><ChevronRight className="size-4" /></Button>
        </div>
        <DatePicker value={date} onChange={setDate} enabled={allDates} />
        <Button variant="ghost" onClick={() => setDate(allDates.at(-1)!)}>Latest</Button>
        <h2 className="ml-2 text-lg font-semibold tracking-tight">{title}</h2>
        {sessions.length > 0 && (
          <ToggleGroup type="single" variant="outline" value={session} onValueChange={(v) => v && setSession(v)} className="ml-auto">
            <ToggleGroupItem value="all" className="px-3 text-xs">All sessions</ToggleGroupItem>
            {sessions.map((k, i) => (
              <ToggleGroupItem key={k} value={k} className="px-3 text-xs">
                {k.startsWith("S") ? `Session ${k.slice(1)}` : k}
                <span className="text-muted-foreground ml-1 hidden text-[10px] xl:inline">{run.config.sessions.split(",")[i] ?? ""}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>

      {view === "day" && <DayView runId={run.id} date={date} session={session} />}
      {view === "week" && (
        <WeekView runId={run.id} monday={monday} days={byDate} sessions={session === "all" ? sessions : [session]}
          onOpenDay={(d) => { setDate(d); setView("day") }} />
      )}
      {view === "month" && (
        <MonthView month={`${date.slice(0, 7)}-01`} days={byDate} startEquity={equityBefore(`${date.slice(0, 7)}-01`)} holidays={holidays}
          onOpenDay={(d) => { setDate(d); setView("day") }} onOpenWeek={(m) => { setDate(m); setView("week") }} />
      )}
      {view === "year" && (
        <YearView year={+date.slice(0, 4)} days={byDate} capital={capital} startEquity={equityBefore(`${date.slice(0, 4)}-01-01`)}
          sessions={session === "all" ? sessions : [session]}
          onOpenMonth={(m) => { setDate(m); setView("month") }} onOpenDay={(d) => { setDate(d); setView("day") }} />
      )}
    </div>
  )
}
