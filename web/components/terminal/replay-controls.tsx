"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FastForward, Pause, Play, Save, SkipForward, StepForward } from "lucide-react"
import { toast } from "sonner"

import { DatePicker } from "@/components/date-picker"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type Tick } from "@/lib/api"
import { applyTick, send, useReplay } from "@/lib/replay-store"

const SPEEDS = [1, 5, 10, 30, 60, 120, 300, 600]

export function useDataDays() {
  const [days, setDays] = React.useState<string[]>([])
  React.useEffect(() => {
    api<string[]>("/data/days?symbol=NIFTY").then(setDays).catch(() => {})
  }, [])
  return days
}

export const START_TIMES = ["09:15", "09:30", "10:00", "10:30", "11:15", "12:15", "13:00", "14:15", "15:00"]

export async function startReplay(date: string, capital: number, keep: boolean, startTime?: string) {
  try {
    const t = await api<Tick>("/replay/start", { method: "POST", json: { date, capital, keep_account: keep, start_time: startTime && startTime !== "09:15" ? startTime : null } })
    applyTick(t)
    toast.success(`Replay ready: ${date}${startTime && startTime !== "09:15" ? ` from ${startTime}` : ""}. Press Play.`)
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : "Could not start replay")
  }
}

export function ReplayStartCard() {
  const days = useDataDays()
  const [date, setDate] = React.useState<string>()
  const [capital, setCapital] = React.useState("200000")
  const [from, setFrom] = React.useState("09:15")
  React.useEffect(() => {
    if (!date && days.length) setDate(days[days.length - 1])
  }, [days, date])
  return (
    <div className="grid h-full place-items-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Replay a trading day</CardTitle>
          <CardDescription>
            Pick a day you have data for. The market replays minute by minute; trade it with the order window (paper money, Kite-style charges).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label>Day</Label>
            <DatePicker value={date} onChange={setDate} enabled={days} className="w-full" />
            {!days.length && (
              <p className="text-muted-foreground text-xs">
                No data yet. Put a NIFTY 50 CSV in the data folder (see the <Link href="/data" className="underline">Data</Link> page).
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Start at</Label>
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {START_TIMES.map((x) => <SelectItem key={x} value={x}>{x === "09:15" ? "09:15 · market open" : x}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">Earlier bars show as history. You can also cut anywhere on the chart with the scissors tool.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Starting capital (₹)</Label>
            <Input className="num" type="number" value={capital} onChange={(e) => setCapital(e.target.value)} />
            <p className="text-muted-foreground text-xs">1 NIFTY lot (65 qty) needs about ₹2 lakh margin.</p>
          </div>
        </CardContent>
        <CardFooter>
          <Button className="w-full" disabled={!date} onClick={() => date && startReplay(date, +capital, false, from)}>
            <Play className="size-4" /> Start replay
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}

export function ReplayControls() {
  const router = useRouter()
  const t = useReplay()
  const days = useDataDays()
  const [keep, setKeep] = React.useState(true)
  if (!t) return null
  const si = SPEEDS.findIndex((s) => s >= t.speed)
  const idx = si < 0 ? SPEEDS.length - 1 : si
  const next = days.find((d) => d > t.date)

  const save = async () => {
    try {
      const r = await api<{ id: string }>("/replay/save", { method: "POST" })
      toast.success("Saved to Results", { action: { label: "Open", onClick: () => router.push(`/results?run=${r.id}`) } })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Save failed")
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
      <DatePicker value={t.date} onChange={(d) => startReplay(d, t.funds.opening_balance, keep)} enabled={days} />
      <Tooltip>
        <TooltipTrigger asChild>
          <Label className="text-muted-foreground flex items-center gap-2 font-normal">
            <Switch checked={keep} onCheckedChange={setKeep} /> Carry account
          </Label>
        </TooltipTrigger>
        <TooltipContent>When switching days, keep the running P&L instead of resetting capital</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      {t.playing ? (
        <Button size="sm" variant="secondary" onClick={() => send({ cmd: "pause" })}><Pause className="size-4" /> Pause</Button>
      ) : (
        <Button size="sm" disabled={t.finished} onClick={() => send({ cmd: "play" })}><Play className="size-4" /> Play</Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="outline" disabled={t.finished} onClick={() => send({ cmd: "step" })}><StepForward /></Button>
        </TooltipTrigger>
        <TooltipContent>Next minute</TooltipContent>
      </Tooltip>
      <ToggleGroup type="single" variant="outline" size="sm" value="" onValueChange={(v) => v && send({ cmd: "advance", n: Number(v) })} disabled={t.finished}>
        {[["5", "+5m"], ["15", "+15m"], ["30", "+30m"], ["60", "+1h"]].map(([n, l]) => (
          <Tooltip key={n}>
            <TooltipTrigger asChild><ToggleGroupItem value={n}>{l}</ToggleGroupItem></TooltipTrigger>
            <TooltipContent>Play {n} minutes at once</TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={t.finished}><SkipForward /> Jump</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Fast-forward to</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {["09:30", "10:00", "11:15", "12:15", "13:00", "14:15", "15:00", "15:30"].map((x) => (
            <DropdownMenuItem key={x} onClick={() => send({ cmd: "jump", to: x })} className="num">{x}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex w-44 items-center gap-2">
        <FastForward className="text-muted-foreground size-4 shrink-0" />
        <Slider min={0} max={SPEEDS.length - 1} step={1} value={[idx]} onValueChange={([v]) => send({ cmd: "speed", value: SPEEDS[v] })} />
        <span className="num text-muted-foreground w-12 text-sm">{SPEEDS[idx]}×</span>
      </div>
      {t.finished && <Badge variant="secondary">Day complete</Badge>}
      <div className="ml-auto flex items-center gap-2">
        {t.finished && next && (
          <Button size="sm" variant="outline" onClick={() => startReplay(next, t.funds.opening_balance, keep)}>Next day →</Button>
        )}
        <Button size="sm" variant="outline" onClick={save}><Save className="size-4" /> Save to Results</Button>
      </div>
    </div>
  )
}
