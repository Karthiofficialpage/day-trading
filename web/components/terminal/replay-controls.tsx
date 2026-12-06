"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, FastForward, Pause, Play, Save, Scissors, SkipBack, SkipForward, StepBack, StepForward, Wallet } from "lucide-react"
import { toast } from "sonner"

import { DatePicker } from "@/components/date-picker"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type Tick } from "@/lib/api"
import { applyTick, send, useReplay } from "@/lib/replay-store"
import { PresetSelect } from "@/components/terminal/presets"
import { QuickQty } from "@/components/terminal/quick-order"

const SPEEDS = [1, 5, 10, 30, 60, 120, 300, 600]

export function useDataDays() {
  const [days, setDays] = React.useState<string[]>([])
  React.useEffect(() => {
    api<string[]>("/data/days?symbol=NIFTY").then(setDays).catch(() => {})
  }, [])
  return days
}

export const START_TIMES = ["09:15", "09:30", "10:00", "10:30", "11:15", "12:15", "13:00", "14:15", "15:00"]

export type Contract = "FUT" | "UNITS" | "OPT"
type ContractInfo = { contract: Contract; display: string; lot_size: number; margin_pct: number; about: string; margin_per_lot?: number; rupees_per_point?: number; premium?: number; option?: string }
export const contractLabel = (c?: Contract) => (c === "UNITS" ? "units" : c === "OPT" ? "options" : "FUT")

export async function startReplay(date: string, capital: number, keep: boolean, startTime?: string, contract: Contract = "OPT") {
  try {
    const t = await api<Tick>("/replay/start", { method: "POST", json: { date, capital, keep_account: keep, contract, start_time: startTime && startTime !== "09:15" ? startTime : null } })
    applyTick(t)
    toast.success(`Replay ready: ${date}${startTime && startTime !== "09:15" ? ` from ${startTime}` : ""}. Press Play.`)
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : "Could not start replay")
  }
}

export function ReplayStartCard({ embedded, initial, onDone, onResume }: {
  embedded?: boolean
  initial?: { date: string; capital: number; contract?: Contract }
  onDone?: () => void
  /** A replay is already running in the engine: offer to continue it instead. */
  onResume?: () => void
}) {
  const running = useReplay()
  const days = useDataDays()
  const [date, setDate] = React.useState<string | undefined>(initial?.date)
  const [capital, setCapital] = React.useState(String(initial?.capital ?? 10000))
  const [from, setFrom] = React.useState("09:15")
  const [contract, setContract] = React.useState<Contract>(initial?.contract ?? "OPT")
  const [info, setInfo] = React.useState<ContractInfo[]>([])
  React.useEffect(() => {
    if (!date && days.length) setDate(days[days.length - 1])
  }, [days, date])
  React.useEffect(() => {
    api<{ quotes: Record<string, { ltp: number }> }>("/snapshot?symbols=NIFTY")
      .then((s) => api<ContractInfo[]>(`/contracts/NIFTY?price=${Object.values(s.quotes ?? s)[0]?.ltp ?? 25000}`))
      .then(setInfo)
      .catch(() => api<ContractInfo[]>("/contracts/NIFTY?price=25000").then(setInfo).catch(() => {}))
  }, [])
  const cur = info.find((c) => c.contract === contract)
  const perLot = cur?.margin_per_lot ?? 0
  const fits = perLot ? Math.floor((+capital * 0.98) / perLot) : null
  const unit = contract === "UNITS" ? "unit" : "lot"
  const card = (
      <Card className={embedded ? "w-full border-0 shadow-none ring-0" : "w-full max-w-md"}>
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
            <p className="text-muted-foreground text-xs">Earlier bars show as history. You can also pick any candle with Select bar under the chart.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="start-preset">Strategy preset</Label>
            <PresetSelect id="start-preset" />
            <p className="text-muted-foreground text-xs">Which rules run on the chart and in auto-trade. Save your own combos from the bookmark in the chart toolbar.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Trade as</Label>
            <ToggleGroup type="single" variant="outline" value={contract} onValueChange={(v) => v && setContract(v as Contract)} className="w-full">
              <ToggleGroupItem value="OPT" className="flex-1">ATM options · 65 qty</ToggleGroupItem>
              <ToggleGroupItem value="UNITS" className="flex-1">Small size · units</ToggleGroupItem>
              <ToggleGroupItem value="FUT" className="flex-1">Futures · lot 65</ToggleGroupItem>
            </ToggleGroup>
            <p className="text-muted-foreground text-xs">
              {contract === "FUT"
                ? "1 NIFTY futures lot = 65 × the index, about ₹2 lakh margin. ₹65 a point. The smallest futures order Kite allows."
                : contract === "OPT"
                ? `Buys the ATM option (strike rounded to 50${cur?.option ? `, e.g. ${cur.option}` : ""}): a CE on a long signal, a PE on a short. 1 lot = 65 qty, cost = premium × 65 (₹${cur?.premium ?? 100} × 65 = ₹${((cur?.premium ?? 100) * 65).toLocaleString("en-IN")}). There is no option data, so the premium is modelled: ₹${cur?.premium ?? 100} at entry, moving ₹0.5 per index point, no time decay.`
                : "Single units at the index price with equity intraday rules (5× MIS leverage). ₹1 a point per unit, like trading a NIFTY ETF."}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cap">Starting capital (₹)</Label>
            <Input id="cap" className="num" type="number" value={capital} onChange={(e) => setCapital(e.target.value)} />
            <ToggleGroup type="single" size="sm" variant="outline" value={capital} onValueChange={(v) => v && setCapital(v)} className="w-full">
              {[["10000", "₹10k"], ["50000", "₹50k"], ["200000", "₹2L"], ["500000", "₹5L"]].map(([v, l]) => (
                <ToggleGroupItem key={v} value={v} className="flex-1">{l}</ToggleGroupItem>
              ))}
            </ToggleGroup>
            {perLot > 0 && (
              <p className={fits ? "text-muted-foreground text-xs" : "text-loss text-xs"}>
                1 {unit} needs about ₹{Math.round(perLot).toLocaleString("en-IN")} {contract === "OPT" ? "premium" : "margin"}.{" "}
                {fits ? `This capital fits ${fits} ${unit}${fits > 1 ? "s" : ""} (₹${(fits * (cur?.rupees_per_point ?? (contract === "FUT" ? 65 : 1))).toLocaleString("en-IN")} a point).` : `Not enough for 1 ${unit}: every order would be rejected for insufficient funds.`}
              </p>
            )}
          </div>
        </CardContent>
        <CardFooter className="flex-col gap-2">
          <Button className="w-full" disabled={!date} onClick={async () => {
            if (!date) return
            await startReplay(date, +capital, false, from, contract)
            onDone?.()
          }}>
            <Play className="size-4" /> Start replay
          </Button>
          {onResume && running && (
            <Button variant="outline" className="w-full" onClick={onResume}>
              Continue the running replay · {running.date} {running.clock.slice(11, 16)} · ₹{Math.round(running.funds.opening_balance).toLocaleString("en-IN")} {contractLabel(running.contract?.NIFTY?.contract)}
            </Button>
          )}
        </CardFooter>
      </Card>
  )
  return embedded ? card : <div className="grid h-full place-items-center p-6">{card}</div>
}

/** Restart with a different capital, contract or start time while a replay is running. */
function NewReplayDialog() {
  const t = useReplay()
  const [open, setOpen] = React.useState(false)
  if (!t) return null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline"><Wallet className="size-4" /> ₹{Math.round(t.funds.opening_balance).toLocaleString("en-IN")} · {contractLabel(t.contract?.NIFTY?.contract)}</Button>
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent>Capital and contract: start a new replay with different ones</TooltipContent>
      </Tooltip>
      <DialogContent className="p-0 sm:max-w-md">
        <DialogTitle className="sr-only">New replay</DialogTitle>
        <ReplayStartCard embedded initial={{ date: t.date, capital: t.funds.opening_balance, contract: t.contract?.NIFTY?.contract }} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** "Carry account" is shared between the bottom replay bar (day switching) and anything else that restarts a day. */
let keepAccount = true

/** Slim strip above the chart: side panel toggle, capital/contract, save. */
export function ReplayControls({ leading }: { leading?: React.ReactNode } = {}) {
  const router = useRouter()
  const t = useReplay()
  if (!t) return leading ? <div className="flex items-center border-b px-2 py-1.5">{leading}</div> : null

  const save = async () => {
    try {
      const r = await api<{ id: string }>("/replay/save", { method: "POST" })
      toast.success("Saved to Results", { action: { label: "Open", onClick: () => router.push(`/results?run=${r.id}`) } })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Save failed")
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b py-1.5 pr-4 pl-2">
      {leading}
      <NewReplayDialog />
      <QuickQty unit={t.contract?.NIFTY?.contract === "UNITS" ? "units" : "lots"} />
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={save}><Save className="size-4" /> Save to Results</Button>
      </div>
    </div>
  )
}

/** TradingView-style replay bar along the bottom of the chart: go-to date on the left, the
 *  bar-replay transport (select bar, play, forward, fast-forward, speed) in the middle. */
export function ReplayBar({ cutting, onCutting }: { cutting: boolean; onCutting: (v: boolean) => void }) {
  const t = useReplay()
  const days = useDataDays()
  const [keep, setKeepState] = React.useState(keepAccount)
  const setKeep = (v: boolean) => {
    keepAccount = v
    setKeepState(v)
  }
  const playingRef = React.useRef(false)
  const practiceRef = React.useRef(false)
  const isPlaying = !!t?.playing || !!t?.reversing
  React.useEffect(() => {
    playingRef.current = isPlaying
    practiceRef.current = !!t?.practice
  }, [isPlaying, t?.practice])
  // keyboard like TradingView: Shift+→ forward one bar, Shift+← back one bar, Shift+↓ play/pause
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.shiftKey || (e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return
      if (e.key === "ArrowRight") {
        e.preventDefault()
        send({ cmd: "step" })
      } else if (e.key === "ArrowLeft") {
        e.preventDefault()
        if (!practiceRef.current) send({ cmd: "back", n: 1 })
      } else if (e.key === "ArrowDown") {
        e.preventDefault()
        send({ cmd: playingRef.current ? "pause" : "play" })
      }
    }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [])
  if (!t) return null
  const si = SPEEDS.findIndex((s) => s >= t.speed)
  const idx = si < 0 ? SPEEDS.length - 1 : si
  const next = days.find((d) => d > t.date)
  const prev = [...days].reverse().find((d) => d < t.date)
  const contract = t.contract?.NIFTY?.contract
  const earliest = t.earliest ?? t.minute
  const atStart = t.minute <= earliest
  const goto = (d: string) => startReplay(d, t.funds.opening_balance, keep, undefined, contract)
  const practice = !!t.practice   // practice day: no going back, no switching days mid-way

  return (
    <div className="bg-background flex flex-wrap items-center gap-1.5 border-t px-2 py-1.5">
      {practice && <Badge variant="outline" className="border-profit/40 text-profit">Practice · no rewind</Badge>}
      {/* left: go to date, like TradingView's bottom toolbar */}
      {!practice && <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="ghost" disabled={!prev} onClick={() => prev && goto(prev)} aria-label="Previous day"><ChevronLeft /></Button>
        </TooltipTrigger>
        <TooltipContent side="top">Previous day</TooltipContent>
      </Tooltip>
      <DatePicker value={t.date} onChange={goto} enabled={days} side="top" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="ghost" disabled={!next} onClick={() => next && goto(next)} aria-label="Next day"><ChevronRight /></Button>
        </TooltipTrigger>
        <TooltipContent side="top">Next day</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Label className="text-muted-foreground ml-1 flex items-center gap-2 text-xs font-normal">
            <Switch size="sm" checked={keep} onCheckedChange={setKeep} /> Carry account
          </Label>
        </TooltipTrigger>
        <TooltipContent side="top">When switching days, keep the running P&L instead of resetting capital</TooltipContent>
      </Tooltip>
      </>}

      {/* middle: bar replay transport */}
      <div className="mx-auto flex items-center gap-1.5">
        {!practice && <>
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle variant="outline" pressed={cutting} onPressedChange={onCutting} aria-label="Select bar" className="gap-1.5 px-2.5">
              <Scissors /> Select bar
            </Toggle>
          </TooltipTrigger>
          <TooltipContent side="top">Click a candle to replay the market from that moment · Esc to cancel</TooltipContent>
        </Tooltip>
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />
        <ToggleGroup type="single" variant="outline" size="sm" value="" onValueChange={(v) => v && send({ cmd: "back", n: Number(v) })} disabled={atStart}>
          {[["60", "−1h"], ["30", "−30m"], ["15", "−15m"], ["5", "−5m"]].map(([n, l]) => (
            <Tooltip key={n}>
              <TooltipTrigger asChild><ToggleGroupItem value={n}>{l}</ToggleGroupItem></TooltipTrigger>
              <TooltipContent side="top">Go back {n} minutes (trades in them are undone)</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon" variant="ghost" disabled={atStart} onClick={() => send({ cmd: "start" })} aria-label="Back to the start"><SkipBack /></Button>
          </TooltipTrigger>
          <TooltipContent side="top">Back to the start of the day</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon" variant="outline" disabled={atStart} onClick={() => send({ cmd: "back", n: 1 })} aria-label="Back one bar"><StepBack /></Button>
          </TooltipTrigger>
          <TooltipContent side="top">Back one minute · Shift+←</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            {t.reversing ? (
              <Button size="icon" variant="secondary" onClick={() => send({ cmd: "pause" })} aria-label="Pause rewind"><Pause /></Button>
            ) : (
              <Button size="icon" variant="outline" disabled={atStart} onClick={() => send({ cmd: "reverse" })} aria-label="Play backwards"><Play className="rotate-180" /></Button>
            )}
          </TooltipTrigger>
          <TooltipContent side="top">{t.reversing ? "Pause" : "Play backwards: rewinds a minute at a time at the replay speed"}</TooltipContent>
        </Tooltip>
        </>}
        <Tooltip>
          <TooltipTrigger asChild>
            {t.playing ? (
              <Button size="icon" variant="secondary" onClick={() => send({ cmd: "pause" })} aria-label="Pause"><Pause /></Button>
            ) : (
              <Button size="icon" disabled={t.finished} onClick={() => send({ cmd: "play" })} aria-label="Play"><Play /></Button>
            )}
          </TooltipTrigger>
          <TooltipContent side="top">{t.playing ? "Pause" : "Play"} · Shift+↓</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon" variant="outline" disabled={t.finished} onClick={() => send({ cmd: "step" })} aria-label="Forward one bar"><StepForward /></Button>
          </TooltipTrigger>
          <TooltipContent side="top">Forward one minute · Shift+→</TooltipContent>
        </Tooltip>
        <ToggleGroup type="single" variant="outline" size="sm" value="" onValueChange={(v) => v && send({ cmd: "advance", n: Number(v) })} disabled={t.finished}>
          {[["5", "+5m"], ["15", "+15m"], ["30", "+30m"], ["60", "+1h"]].map(([n, l]) => (
            <Tooltip key={n}>
              <TooltipTrigger asChild><ToggleGroupItem value={n}>{l}</ToggleGroupItem></TooltipTrigger>
              <TooltipContent side="top">Play {n} minutes at once</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline"><SkipForward /> Jump</Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="top">Go to a time: forward plays the bars, earlier rewinds</TooltipContent>
          </Tooltip>
          <DropdownMenuContent side="top">
            <DropdownMenuLabel>Go to</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {["09:15", "09:30", "10:00", "11:15", "12:15", "13:00", "14:15", "15:00", "15:30"].map((x) => {
              const m = +x.slice(0, 2) * 60 + +x.slice(3)
              const earlier = m < t.minute
              if (practice && earlier) return null
              return (
                <DropdownMenuItem key={x} disabled={m === t.minute || (earlier ? m < earliest && t.minute <= earliest : t.finished)}
                  onClick={() => send({ cmd: "jump", to: x })} className="num justify-between gap-6">
                  {x} <span className="text-muted-foreground text-xs">{earlier ? "rewind" : "forward"}</span>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="ml-1 flex w-36 items-center gap-2">
          <FastForward className="text-muted-foreground size-4 shrink-0" />
          <Slider min={0} max={SPEEDS.length - 1} step={1} value={[idx]} onValueChange={([v]) => send({ cmd: "speed", value: SPEEDS[v] })} />
          <span className="num text-muted-foreground w-10 text-xs">{SPEEDS[idx]}×</span>
        </div>
      </div>

      {/* right: clock and end of day */}
      <div className="flex items-center gap-2">
        {t.finished ? (
          <>
            <Badge variant="secondary">{practice ? "Day settled" : "Day complete"}</Badge>
            {next && !practice && <Button size="sm" variant="outline" onClick={() => goto(next)}>Next day →</Button>}
          </>
        ) : (
          <span className="num text-muted-foreground text-xs">{t.clock.slice(11, 16)}</span>
        )}
      </div>
    </div>
  )
}
