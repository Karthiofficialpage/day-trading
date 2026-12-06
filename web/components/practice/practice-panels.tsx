"use client"

import * as React from "react"
import Link from "next/link"
import { BookOpenCheck, Dices, Flag, Pencil, Play, Star, Trash2, Wallet } from "lucide-react"
import { toast } from "sonner"

import { DatePicker } from "@/components/date-picker"
import { START_TIMES, useDataDays, type Contract } from "@/components/terminal/replay-controls"
import { QuickQty } from "@/components/terminal/quick-order"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type PracticeSummary, type PracticeTrade, type Tick } from "@/lib/api"
import { inr, pnlClass, price, signedInr } from "@/lib/format"
import { applyTick, onEvent, useReplay } from "@/lib/replay-store"
import { cn } from "@/lib/utils"

export const SETUPS = ["E1 level break", "Value area", "S/R 3rd touch", "Scalp", "Level break", "Opening range", "Trend pullback", "Own idea"]
export const MISTAKES = ["None", "Entered early", "Entered late", "Chased", "Moved the stop", "No stop", "Too big", "Revenge trade", "Exited early", "Held a loser"]

/** The practice account, refreshed when a practice trade closes or the day settles. */
export function usePractice() {
  const [data, setData] = React.useState<PracticeSummary | null>(null)
  const load = React.useCallback(() => {
    api<PracticeSummary>("/practice/account").then(setData).catch(() => {})
  }, [])
  React.useEffect(() => {
    load()
    return onEvent((e) => {
      if (e.kind === "trade" || e.kind === "practice") load()
    })
  }, [load])
  return { data, reload: load }
}

export function PracticeStartCard({ onDone }: { onDone?: () => void }) {
  const { data } = usePractice()
  const days = useDataDays()
  const [date, setDate] = React.useState<string | undefined>()
  const [from, setFrom] = React.useState("09:15")
  const [contract, setContract] = React.useState<Contract>("OPT")
  const [busy, setBusy] = React.useState(false)
  const done = new Set(data?.days.map((d) => d.date) ?? [])
  const start = async (random: boolean) => {
    setBusy(true)
    try {
      const t = await api<Tick>("/practice/start", {
        method: "POST", json: { date: random ? null : date, contract, start_time: from !== "09:15" ? from : null },
      })
      applyTick(t)
      toast.success(`Practice day ready${random ? "" : `: ${t.date}`}. Press Play and trade it like a live day.`)
      onDone?.()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not start the practice day")
    } finally {
      setBusy(false)
    }
  }
  const cash = data?.account.cash
  return (
    <div className="grid h-full place-items-center overflow-auto p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Practice with fake money</CardTitle>
          <CardDescription>
            Trade a past day by hand, as you would on Kite. Every order and trade is saved to your practice journal, and the day&apos;s P&L carries into your account. No rewinds, no auto-trading.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="bg-muted/50 flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="text-muted-foreground text-xs">Practice account</div>
              <div className="num text-lg font-semibold">{inr(cash)}</div>
            </div>
            <div className="num text-right text-xs">
              <div className="text-muted-foreground">{data?.stats.trades ?? 0} trades · {data?.stats.days ?? 0} days</div>
              <div className={cn("font-medium", pnlClass(data?.stats.net))}>{signedInr(data?.stats.net)} so far</div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Day</Label>
            <DatePicker value={date} onChange={setDate} enabled={days} className="w-full" />
            <p className="text-muted-foreground text-xs">
              Or press <b>Random day</b> for a day you haven&apos;t practised: you won&apos;t know what&apos;s coming.{date && done.has(date) ? " You've practised this day before." : ""}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Start at</Label>
              <Select value={from} onValueChange={setFrom}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {START_TIMES.map((x) => <SelectItem key={x} value={x}>{x === "09:15" ? "09:15 · open" : x}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Trade as</Label>
              <Select value={contract} onValueChange={(v) => setContract(v as Contract)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="OPT">ATM options · 65 qty</SelectItem>
                  <SelectItem value="FUT">Futures · lot 65</SelectItem>
                  <SelectItem value="UNITS">Small size · units</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {cash != null && cash <= 0 && (
            <p className="text-loss text-xs">The account is empty. Add funds or reset it in the <Link href="/journal" className="underline">Journal</Link>.</p>
          )}
        </CardContent>
        <CardFooter className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={busy} onClick={() => start(true)}><Dices /> Random day</Button>
          <Button disabled={busy || !date} onClick={() => start(false)}><Play /> Start day</Button>
        </CardFooter>
      </Card>
    </div>
  )
}

/** Delete a practice day (or discard the running one): its orders and trades go, and its P&L comes back out of cash. */
export function DeleteDayDialog({ day, onClose, onDone }: {
  day: { id: number; date: string; trades: number; net: number; running: boolean } | null
  onClose: () => void
  onDone?: () => void
}) {
  const del = async () => {
    if (!day) return
    try {
      await api(`/practice/days/${day.id}`, { method: "DELETE" })
      toast.success(day.running ? `Discarded the practice day ${day.date}` : `Deleted the practice day ${day.date}`)
      onDone?.()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not delete the day")
    }
    onClose()
  }
  return (
    <AlertDialog open={!!day} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{day?.running ? "Discard this practice day?" : `Delete the practice day ${day?.date}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {day?.running
              ? "The replay stops and nothing from today is kept: its orders, trades and P&L are thrown away and your cash stays as it was before the day."
              : <>Its {day?.trades} trade{day?.trades === 1 ? "" : "s"}, orders and journal notes are removed, and its {signedInr(day?.net)} is taken back out of your cash, as if you never traded it.</>}{" "}
            This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={del} variant="destructive">{day?.running ? "Discard day" : "Delete day"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Strip above the chart on a practice day: account cash, live equity, end the day. */
export function PracticeControls({ leading }: { leading?: React.ReactNode }) {
  const t = useReplay()
  const { data, reload } = usePractice()
  const [confirm, setConfirm] = React.useState(false)
  const [discard, setDiscard] = React.useState(false)
  const live = t?.practice
  const net = t?.funds.net_pnl ?? 0
  React.useEffect(() => {
    reload()
  }, [live?.day_id, reload])
  const end = async () => {
    try {
      const d = await api<{ net: number; cash_after: number }>("/practice/end", { method: "POST" })
      toast.success(`Day settled: ${signedInr(d.net)}. Account ${inr(d.cash_after)}.`)
      reload()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not end the day")
    }
    setConfirm(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-3 border-b py-1.5 pr-4 pl-2">
      {leading}
      <Badge variant="outline" className="gap-1.5"><Wallet className="size-3.5" /> Practice account</Badge>
      <span className="num text-sm">
        <span className="text-muted-foreground">Cash </span><span className="font-medium">{inr(live ? live.cash_before : data?.account.cash)}</span>
      </span>
      {live && (
        <span className="num text-sm">
          <span className="text-muted-foreground">Today </span>
          <span className={cn("font-semibold", pnlClass(net))}>{signedInr(net)}</span>
          <span className="text-muted-foreground"> → {inr(live.cash_before + net)}</span>
        </span>
      )}
      {t && <QuickQty unit={t.contract?.NIFTY?.contract === "UNITS" ? "units" : "lots"} />}
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="outline" asChild><Link href="/journal"><BookOpenCheck /> Journal</Link></Button>
        {live ? (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="ghost" onClick={() => setDiscard(true)}><Trash2 /> Discard day</Button>
              </TooltipTrigger>
              <TooltipContent>Throw this day away: nothing from it is kept</TooltipContent>
            </Tooltip>
            <Button size="sm" variant="outline" onClick={() => setConfirm(true)}><Flag /> End day</Button>
          </>
        ) : t ? (
          <Badge variant="secondary">{t.finished ? "Day settled" : "Not a practice day"}</Badge>
        ) : null}
      </div>
      <DeleteDayDialog day={discard && live ? { id: live.day_id, date: live.date, trades: t?.trades.length ?? 0, net, running: true } : null}
        onClose={() => setDiscard(false)} onDone={reload} />
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>End this practice day?</DialogTitle>
            <DialogDescription>
              Open positions are squared off at the current price and pending orders cancelled. Today&apos;s {signedInr(net)} (after charges) goes into your account.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>Keep trading</Button>
            <Button onClick={end}>End day</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Stars({ value, onChange }: { value: number; onChange?: (v: number) => void }) {
  return (
    <span className="inline-flex">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={!onChange} onClick={() => onChange?.(n === value ? 0 : n)} aria-label={`${n} stars`}
          className={cn("p-0.5", onChange && "hover:text-foreground", n <= value ? "text-amber-500" : "text-muted-foreground/40")}>
          <Star className={cn("size-3.5", n <= value && "fill-current")} />
        </button>
      ))}
    </span>
  )
}

/** Edit one trade's journal entry: why you took it, how it went, what to do better. */
export function JournalDialog({ trade, onClose, onSaved }: { trade: PracticeTrade | null; onClose: () => void; onSaved: (t: PracticeTrade) => void }) {
  const [f, setF] = React.useState({ setup: "", rating: 0, mistake: "None", tags: "", note: "" })
  React.useEffect(() => {
    if (trade) setF({ setup: trade.setup, rating: trade.rating, mistake: trade.mistake || "None", tags: trade.tags, note: trade.note })
  }, [trade])
  if (!trade) return null
  const save = async () => {
    try {
      const t = await api<PracticeTrade>(`/practice/trades/${trade.id}`, { method: "PATCH", json: f })
      onSaved({ ...trade, ...t })
      toast.success("Journal saved")
      onClose()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save")
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{trade.direction === "LONG" ? "Long" : "Short"} {trade.option ?? trade.symbol} · {trade.date}</DialogTitle>
          <DialogDescription className="num">
            {trade.entry_ts.slice(11, 16)} @ {price(trade.entry_price)} → {trade.exit_ts.slice(11, 16)} @ {price(trade.exit_price)} ·{" "}
            <span className={pnlClass(trade.net)}>{signedInr(trade.net)}</span> ({trade.points > 0 ? "+" : ""}{trade.points} pts)
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Setup</FieldLabel>
              <Select value={f.setup || undefined} onValueChange={(v) => setF({ ...f, setup: v })}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Pick one" /></SelectTrigger>
                <SelectContent>{SETUPS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Mistake</FieldLabel>
              <Select value={f.mistake} onValueChange={(v) => setF({ ...f, mistake: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{MISTAKES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel>How well did you follow your plan?</FieldLabel>
            <Stars value={f.rating} onChange={(rating) => setF({ ...f, rating })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="j-tags">Tags</FieldLabel>
            <Input id="j-tags" placeholder="gap day, news, 2nd attempt" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="j-note">Notes</FieldLabel>
            <Textarea id="j-note" rows={4} placeholder="Why you took it, what you saw, what you'd do differently" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Practice trades in a table, each with its journal entry. */
export function TradeJournalTable({ trades, onChange, showDate, onDeleted, runningDayId }: {
  trades: PracticeTrade[]; onChange: (t: PracticeTrade) => void; showDate?: boolean
  /** Show a delete button; called after a trade is deleted. */
  onDeleted?: (t: PracticeTrade) => void
  /** Trades of the running day can't be deleted until it ends. */
  runningDayId?: number | null
}) {
  const [edit, setEdit] = React.useState<PracticeTrade | null>(null)
  const [del, setDel] = React.useState<PracticeTrade | null>(null)
  const remove = async () => {
    if (!del) return
    try {
      await api(`/practice/trades/${del.id}`, { method: "DELETE" })
      toast.success("Trade deleted")
      onDeleted?.(del)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not delete the trade")
    }
    setDel(null)
  }
  return (
    <>
      <Table className="num">
        <TableHeader>
          <TableRow>
            {showDate && <TableHead>Day</TableHead>}
            <TableHead>Entry</TableHead><TableHead>Side</TableHead><TableHead>Instrument</TableHead>
            <TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Exit</TableHead>
            <TableHead className="text-right">Points</TableHead><TableHead className="text-right">Net</TableHead>
            <TableHead>Setup</TableHead><TableHead>Plan</TableHead><TableHead>Mistake</TableHead><TableHead>Notes</TableHead><TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {trades.map((t) => (
            <TableRow key={t.id}>
              {showDate && <TableCell>{t.date}</TableCell>}
              <TableCell>{t.entry_ts.slice(11, 16)}–{t.exit_ts.slice(11, 16)}</TableCell>
              <TableCell>
                <Badge variant="outline" className={cn("border-transparent", t.direction === "LONG" ? "bg-buy/15 text-buy" : "bg-sell/15 text-sell")}>
                  {t.direction === "LONG" ? "BUY" : "SELL"}
                </Badge>
              </TableCell>
              <TableCell className="font-medium">{t.option ?? t.symbol}<span className="text-muted-foreground ml-1 text-xs font-normal">{t.exit_reason}</span></TableCell>
              <TableCell className="text-right">{t.qty}</TableCell>
              <TableCell className="text-right">{price(t.entry_price)}</TableCell>
              <TableCell className="text-right">{price(t.exit_price)}</TableCell>
              <TableCell className={cn("text-right", pnlClass(t.points))}>{t.points > 0 ? "+" : ""}{t.points.toFixed(2)}</TableCell>
              <TableCell className={cn("text-right font-medium", pnlClass(t.net))}>{signedInr(t.net)}</TableCell>
              <TableCell>{t.setup || <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell><Stars value={t.rating} /></TableCell>
              <TableCell>{t.mistake && t.mistake !== "None" ? <Badge variant="outline" className="text-loss">{t.mistake}</Badge> : <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell className="text-muted-foreground max-w-56 truncate" title={t.note}>{t.note || "—"}</TableCell>
              <TableCell className="text-right">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon-sm" variant="ghost" onClick={() => setEdit(t)} aria-label="Write the journal entry"><Pencil /></Button>
                  </TooltipTrigger>
                  <TooltipContent>Journal: setup, plan, mistake, notes</TooltipContent>
                </Tooltip>
                {onDeleted && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span>
                        <Button size="icon-sm" variant="ghost" disabled={t.day_id === runningDayId} onClick={() => setDel(t)} aria-label="Delete this trade"><Trash2 /></Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{t.day_id === runningDayId ? "End the day first to delete its trades" : "Delete this trade"}</TooltipContent>
                  </Tooltip>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <JournalDialog trade={edit} onClose={() => setEdit(null)} onSaved={onChange} />
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this trade?</AlertDialogTitle>
            <AlertDialogDescription>
              The {del?.direction === "LONG" ? "buy" : "sell"} of {del?.date} {del?.entry_ts.slice(11, 16)} and its notes are removed, and its {signedInr(del?.net)} is taken back out of your cash and that day&apos;s totals. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={remove} variant="destructive">Delete trade</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Bottom-panel tab on a practice day: today's saved trades, ready for notes. */
export function JournalTab() {
  const t = useReplay()
  const dayId = t?.practice?.day_id ?? null
  const [trades, setTrades] = React.useState<PracticeTrade[]>([])
  const [lastDay, setLastDay] = React.useState<number | null>(null)
  const id = dayId ?? lastDay
  React.useEffect(() => {
    if (dayId) setLastDay(dayId)
  }, [dayId])
  const load = React.useCallback(() => {
    if (id) api<PracticeTrade[]>(`/practice/trades?day_id=${id}`).then(setTrades).catch(() => {})
  }, [id])
  React.useEffect(() => {
    load()
    return onEvent((e) => {
      if (e.kind === "trade") load()
    })
  }, [load])
  if (!trades.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon"><BookOpenCheck /></EmptyMedia>
          <EmptyTitle>No trades saved today yet</EmptyTitle>
          <EmptyDescription>Each trade lands here when it closes, saved to your practice journal. Add the setup and a note while it&apos;s fresh.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  return <TradeJournalTable trades={trades} onChange={(x) => setTrades((ts) => ts.map((y) => (y.id === x.id ? x : y)))} />
}

