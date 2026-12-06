"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowRight, BookOpenCheck, RotateCcw, Trash2, Wallet } from "lucide-react"
import { toast } from "sonner"

import { Kpi, KpiGrid } from "@/components/perf/kpi"
import { DeleteDayDialog, TradeJournalTable, usePractice } from "@/components/practice/practice-panels"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, ApiError, type LedgerRow, type PracticeTrade } from "@/lib/api"
import { inr, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

function FundsDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = React.useState<"add" | "withdraw" | "reset">("add")
  const [amount, setAmount] = React.useState("50000")
  const submit = async () => {
    const v = Number(amount)
    if (!Number.isFinite(v) || v <= 0) return toast.error("Enter an amount above 0")
    try {
      if (mode === "reset") await api("/practice/reset", { method: "POST", json: { capital: v } })
      else await api("/practice/funds", { method: "POST", json: { amount: mode === "add" ? v : -v } })
      toast.success(mode === "reset" ? `Account reset to ${inr(v)}` : mode === "add" ? `Added ${inr(v)}` : `Withdrew ${inr(v)}`)
      onDone()
      onClose()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Failed")
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Funds</DialogTitle>
          <DialogDescription>Fake money only. Resetting sets a fresh balance; your past days and journal stay.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => v && setMode(v as typeof mode)} className="w-full">
            <ToggleGroupItem value="add" className="flex-1">Add</ToggleGroupItem>
            <ToggleGroupItem value="withdraw" className="flex-1">Withdraw</ToggleGroupItem>
            <ToggleGroupItem value="reset" className="flex-1">Reset</ToggleGroupItem>
          </ToggleGroup>
          <Field>
            <FieldLabel htmlFor="f-amt">{mode === "reset" ? "New balance (₹)" : "Amount (₹)"}</FieldLabel>
            <Input id="f-amt" type="number" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <FieldDescription>1 NIFTY futures lot needs about ₹2 lakh margin; options about ₹6,500 a lot.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={mode === "reset" ? "destructive" : "default"} onClick={submit}>{mode === "reset" ? "Reset account" : mode === "add" ? "Add funds" : "Withdraw"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function JournalPage() {
  const { data, reload } = usePractice()
  const [trades, setTrades] = React.useState<PracticeTrade[]>([])
  const [ledger, setLedger] = React.useState<LedgerRow[]>([])
  const [funds, setFunds] = React.useState(false)
  const [delDay, setDelDay] = React.useState<{ id: number; date: string; trades: number; net: number; running: boolean } | null>(null)
  const loadAll = React.useCallback(() => {
    reload()
    api<PracticeTrade[]>("/practice/trades").then(setTrades).catch(() => {})
    api<LedgerRow[]>("/practice/ledger").then(setLedger).catch(() => {})
  }, [reload])
  React.useEffect(() => {
    loadAll()
  }, [loadAll])

  const s = data?.stats
  const acct = data?.account
  const growth = (data?.days ?? []).reduce((a, d) => a + (d.ended_at ? d.net : 0), 0)   // all settled practice days

  return (
    <div className="@container/main mx-auto flex w-full max-w-[1600px] flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Practice journal</h1>
          <p className="text-muted-foreground">Every trade you placed by hand on a practice day, saved in the practice database. Fake money, Kite-style charges.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setFunds(true)}><Wallet /> Funds</Button>
          <Button asChild><Link href="/practice">Practice a day <ArrowRight /></Link></Button>
        </div>
      </div>

      <KpiGrid>
        <Kpi label="Account cash" value={inr(acct?.cash)} trend={acct ? { value: signedInr(growth, 0), up: growth >= 0 } : null}
          footer={data?.live ? `A practice day (${data.live.date}) is running: ${signedInr(data.live.net_pnl)} so far` : "Carries from one practice day to the next"} />
        <Kpi label="Net P&L (all trades)" value={signedInr(s?.net)} valueClass={pnlClass(s?.net)}
          footer={`${s?.points != null ? `${s.points > 0 ? "+" : ""}${s.points.toFixed(1)} index points` : "—"} · after charges`} />
        <Kpi label="Win rate" value={s?.win_rate != null ? `${s.win_rate}%` : "—"}
          footer={`${s?.wins ?? 0} wins · ${s?.losses ?? 0} losses · profit factor ${s?.profit_factor ?? "—"}`} />
        <Kpi label="Per trade" value={signedInr(s?.expectancy)} valueClass={pnlClass(s?.expectancy)}
          footer={`Avg win ${signedInr(s?.avg_win, 0)} · avg loss ${signedInr(s?.avg_loss, 0)} · ${s?.green_days ?? 0}/${s?.days ?? 0} green days`} />
      </KpiGrid>

      {data && !data.days.length ? (
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><BookOpenCheck /></EmptyMedia>
                <EmptyTitle>No practice days yet</EmptyTitle>
                <EmptyDescription>Start a practice day, trade it by hand, and your orders and trades show up here.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent><Button asChild><Link href="/practice">Practice a day</Link></Button></EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <Tabs defaultValue="trades">
          <TabsList>
            <TabsTrigger value="trades">Trades</TabsTrigger>
            <TabsTrigger value="days">Days</TabsTrigger>
            <TabsTrigger value="setups">By setup</TabsTrigger>
            <TabsTrigger value="ledger">Ledger</TabsTrigger>
          </TabsList>
          <TabsContent value="trades">
            <Card>
              <CardHeader>
                <CardTitle>Trades</CardTitle>
                <CardDescription>Click the pencil to log the setup, how well you followed your plan, any mistake and notes. The bin deletes a trade and takes its P&amp;L back out of your cash.</CardDescription>
              </CardHeader>
              <CardContent>
                <TradeJournalTable showDate trades={trades} runningDayId={data?.live?.day_id ?? null} onDeleted={() => loadAll()} onChange={(x) => {
                  setTrades((ts) => ts.map((y) => (y.id === x.id ? x : y)))
                  reload()
                }} />
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="days">
            <Card>
              <CardHeader>
                <CardTitle>Practice days</CardTitle>
                <CardDescription>Cash before and after each day. A day settles at 15:30, when you press End day, or when you start another day. Delete a day you don&apos;t want to keep: its trades go and its P&amp;L comes back out of your cash.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table className="num">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Day</TableHead><TableHead>Contract</TableHead><TableHead className="text-right">Trades</TableHead><TableHead className="text-right">Wins</TableHead>
                      <TableHead className="text-right">Realised</TableHead><TableHead className="text-right">Charges</TableHead><TableHead className="text-right">Net</TableHead>
                      <TableHead className="text-right">Cash before</TableHead><TableHead className="text-right">Cash after</TableHead><TableHead>Status</TableHead><TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data?.days.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-medium">{d.date}</TableCell>
                        <TableCell>{d.contract}</TableCell>
                        <TableCell className="text-right">{d.trades}</TableCell>
                        <TableCell className="text-right">{d.wins}</TableCell>
                        <TableCell className={cn("text-right", pnlClass(d.realized))}>{signedInr(d.realized)}</TableCell>
                        <TableCell className="text-muted-foreground text-right">{inr(d.charges)}</TableCell>
                        <TableCell className={cn("text-right font-medium", pnlClass(d.net))}>{signedInr(d.net)}</TableCell>
                        <TableCell className="text-right">{inr(d.cash_before)}</TableCell>
                        <TableCell className="text-right">{inr(d.cash_after)}</TableCell>
                        <TableCell>{d.ended_at ? <Badge variant="secondary">Settled</Badge> : <Badge variant="outline" className="text-profit">Running</Badge>}</TableCell>
                        <TableCell className="text-right">
                          <Button size="icon-sm" variant="ghost" aria-label={`Delete the practice day ${d.date}`}
                            onClick={() => setDelDay({ id: d.id, date: d.date, trades: d.trades, net: d.ended_at ? d.net : data?.live?.net_pnl ?? 0, running: !d.ended_at })}>
                            <Trash2 />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="setups">
            <Card>
              <CardHeader>
                <CardTitle>By setup</CardTitle>
                <CardDescription>Which of your setups make money. Tag trades with a setup in the Trades tab.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table className="num">
                  <TableHeader>
                    <TableRow><TableHead>Setup</TableHead><TableHead className="text-right">Trades</TableHead><TableHead className="text-right">Win rate</TableHead><TableHead className="text-right">Net</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {s?.by_setup.map((x) => (
                      <TableRow key={x.setup}>
                        <TableCell className="font-medium">{x.setup}</TableCell>
                        <TableCell className="text-right">{x.trades}</TableCell>
                        <TableCell className="text-right">{Math.round((x.wins / x.trades) * 100)}%</TableCell>
                        <TableCell className={cn("text-right font-medium", pnlClass(x.net))}>{signedInr(x.net)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="ledger">
            <Card>
              <CardHeader>
                <CardTitle>Ledger</CardTitle>
                <CardDescription>Every change to the account&apos;s cash.</CardDescription>
                <Button variant="ghost" size="sm" className="w-fit" onClick={() => setFunds(true)}><RotateCcw /> Add, withdraw or reset</Button>
              </CardHeader>
              <CardContent>
                <Table className="num">
                  <TableHeader>
                    <TableRow><TableHead>When</TableHead><TableHead>What</TableHead><TableHead>Note</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Cash after</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledger.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell>{l.at.replace("T", " ").slice(0, 16)}</TableCell>
                        <TableCell className="capitalize">{l.kind === "day" ? "Practice day" : l.kind}</TableCell>
                        <TableCell className="text-muted-foreground">{l.note}</TableCell>
                        <TableCell className={cn("text-right", l.kind === "day" && pnlClass(l.amount))}>{l.kind === "reset" ? inr(l.amount) : signedInr(l.amount)}</TableCell>
                        <TableCell className="text-right">{inr(l.cash_after)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
      <FundsDialog open={funds} onClose={() => setFunds(false)} onDone={loadAll} />
      <DeleteDayDialog day={delDay} onClose={() => setDelDay(null)} onDone={loadAll} />
    </div>
  )
}
