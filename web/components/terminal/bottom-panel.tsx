"use client"

import * as React from "react"
import { Pencil, X } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DayCompare, type DaySummary } from "@/components/perf/day-compare"
import { SignalsTab } from "@/components/terminal/signals-tab"
import { api, type Order, type Position } from "@/lib/api"
import { inr, pnlClass, price, signedInr } from "@/lib/format"
import { useReplay } from "@/lib/replay-store"
import { cn } from "@/lib/utils"

const time = (s: string | null) => (s ? s.slice(11, 16) : "")

function StatusBadge({ s }: { s: string }) {
  const cls =
    s === "COMPLETE" ? "bg-profit-muted text-profit border-transparent" :
    s === "REJECTED" ? "bg-loss-muted text-loss border-transparent" :
    s === "CANCELLED" ? "text-muted-foreground" : "border-buy/40 text-buy"
  return <Badge variant="outline" className={cn("font-medium", cls)}>{s}</Badge>
}

function SideBadge({ side }: { side: string }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", side === "BUY" ? "bg-buy/15 text-buy" : "bg-sell/15 text-sell")}>
      {side}
    </Badge>
  )
}

export function BottomPanel({
  tab,
  onTab,
  onModify,
  onSelect,
  extra,
}: {
  tab: string
  onTab: (t: string) => void
  onModify: (o: Order) => void
  onSelect: (s: string) => void
  /** One more tab (the practice journal). */
  extra?: { value: string; label: string; content: React.ReactNode }
}) {
  const t = useReplay()
  const orders = t?.orders ?? []
  const open = orders.filter((o) => o.status === "OPEN" || o.status === "TRIGGER PENDING")
  const done = orders.filter((o) => !(o.status === "OPEN" || o.status === "TRIGGER PENDING"))
  const positions = t?.positions ?? []
  const totalPnl = positions.reduce((a, p) => a + p.pnl, 0)

  const cancel = async (o: Order) => {
    try {
      await api(`/replay/orders/${o.id}`, { method: "DELETE" })
      toast(`Cancelled ${o.side} ${o.symbol}`)
    } catch (e) {
      toast.error(String((e as Error).message))
    }
  }
  const exit = async (p: Position) => {
    try {
      await api("/replay/positions/exit", { method: "POST", json: { symbol: p.symbol, product: p.product } })
      toast(`Exited ${p.display}`)
    } catch (e) {
      toast.error(String((e as Error).message))
    }
  }

  return (
    <Tabs value={tab} onValueChange={onTab} className="flex h-full flex-col gap-0">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <TabsList>
          <TabsTrigger value="orders">Orders {open.length > 0 && <Badge variant="secondary" className="num h-5 min-w-5 rounded-full px-1">{open.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="positions">Positions {positions.some((p) => p.qty) && <Badge variant="secondary" className="num h-5 min-w-5 rounded-full px-1">{positions.filter((p) => p.qty).length}</Badge>}</TabsTrigger>
          <TabsTrigger value="trades">Trades</TabsTrigger>
          <TabsTrigger value="signals">Signals</TabsTrigger>
          <TabsTrigger value="funds">Funds</TabsTrigger>
          <TabsTrigger value="days">Compare days</TabsTrigger>
          {extra && <TabsTrigger value={extra.value}>{extra.label}</TabsTrigger>}
        </TabsList>
        {t && (
          <div className="num text-sm">
            <span className="text-muted-foreground">Day P&L </span>
            <span className={cn("font-semibold", pnlClass(t.funds.net_pnl))}>{signedInr(t.funds.net_pnl)}</span>
            <span className="text-muted-foreground"> (after ₹{t.funds.charges.total.toLocaleString("en-IN")} charges)</span>
          </div>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <TabsContent value="orders" className="m-0">
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead><TableHead>Type</TableHead><TableHead>Instrument</TableHead><TableHead>Product</TableHead>
                <TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Trigger</TableHead><TableHead className="text-right">Avg.</TableHead><TableHead>Status</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...open, ...done].map((o) => (
                <TableRow key={o.id} className="cursor-pointer" onClick={() => onSelect(o.symbol)}>
                  <TableCell>{time(o.updated_at || o.placed_at)}</TableCell>
                  <TableCell><SideBadge side={o.option_side ?? o.side} /></TableCell>
                  <TableCell className="font-medium">{o.option ?? o.symbol} <span className="text-muted-foreground font-normal">{o.order_type}{o.tag !== "manual" ? ` · ${o.tag}` : ""}</span></TableCell>
                  <TableCell>{o.product}</TableCell>
                  <TableCell className="text-right">{o.filled_qty}/{o.qty}</TableCell>
                  <TableCell className="text-right">{o.price ? price(o.price) : "—"}</TableCell>
                  <TableCell className="text-right">{o.trigger ? price(o.trigger) : "—"}</TableCell>
                  <TableCell className="text-right">
                    {o.option_side && o.premium != null
                      ? <>{price(o.premium)} <span className="text-muted-foreground text-xs">idx {o.avg_price ? price(o.avg_price) : "—"}</span></>
                      : o.avg_price ? price(o.avg_price) : "—"}
                  </TableCell>
                  <TableCell title={o.reason}><StatusBadge s={o.status} />{o.reason && o.status !== "COMPLETE" && <span className="text-muted-foreground ml-2 max-w-60 truncate">{o.reason}</span>}</TableCell>
                  <TableCell className="text-right">
                    {(o.status === "OPEN" || o.status === "TRIGGER PENDING") && (
                      <div className="flex justify-end gap-1">
                        <Button size="icon" variant="ghost" className="size-6" onClick={(e) => { e.stopPropagation(); onModify(o) }}><Pencil className="size-3" /></Button>
                        <Button size="icon" variant="ghost" className="size-6" onClick={(e) => { e.stopPropagation(); cancel(o) }}><X className="size-3" /></Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!orders.length && <TableRow><TableCell colSpan={10} className="text-muted-foreground h-20 text-center">No orders yet. Press B or S on a watchlist row.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="positions" className="m-0">
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead><TableHead>Instrument</TableHead><TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Avg.</TableHead><TableHead className="text-right">LTP</TableHead>
                <TableHead className="text-right">Realised</TableHead><TableHead className="text-right">Unrealised</TableHead>
                <TableHead className="text-right">P&L</TableHead><TableHead className="text-right">Charges</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {positions.map((p) => (
                <TableRow key={p.symbol + p.product} className={cn("cursor-pointer", !p.qty && "opacity-60")} onClick={() => onSelect(p.symbol)}>
                  <TableCell><Badge variant="outline">{p.product}</Badge></TableCell>
                  <TableCell className="font-medium">{p.display}</TableCell>
                  <TableCell className={cn("text-right", p.option ? "text-buy" : p.qty > 0 ? "text-buy" : p.qty < 0 ? "text-sell" : "")}>{p.option ? Math.abs(p.qty) : p.qty}{p.lots != null && p.qty ? ` (${Math.abs(p.lots)} lot)` : ""}</TableCell>
                  <TableCell className="text-right">{p.option ? <>{price(p.premium_avg ?? null)} <span className="text-muted-foreground text-xs">idx {price(p.avg_price || null)}</span></> : price(p.avg_price || null)}</TableCell>
                  <TableCell className="text-right">{p.option ? <>{price(p.premium_ltp ?? null)} <span className="text-muted-foreground text-xs">idx {price(p.ltp)}</span></> : price(p.ltp)}</TableCell>
                  <TableCell className={cn("text-right", pnlClass(p.realized))}>{signedInr(p.realized)}</TableCell>
                  <TableCell className={cn("text-right", pnlClass(p.unrealized))}>{signedInr(p.unrealized)}</TableCell>
                  <TableCell className={cn("text-right font-medium", pnlClass(p.pnl))}>{signedInr(p.pnl)}</TableCell>
                  <TableCell className="text-muted-foreground text-right">{inr(p.charges)}</TableCell>
                  <TableCell className="text-right">
                    {p.qty !== 0 && <Button size="sm" variant="outline" className="h-7" onClick={(e) => { e.stopPropagation(); exit(p) }}>Exit</Button>}
                  </TableCell>
                </TableRow>
              ))}
              {!positions.length && <TableRow><TableCell colSpan={10} className="text-muted-foreground h-20 text-center">No positions.</TableCell></TableRow>}
            </TableBody>
            {positions.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={7}>Total (before charges)</TableCell>
                  <TableCell className={cn("text-right font-semibold", pnlClass(totalPnl))}>{signedInr(totalPnl)}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </TabsContent>

        <TabsContent value="trades" className="m-0">
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>Instrument</TableHead><TableHead>Side</TableHead><TableHead className="text-right">Qty</TableHead>
                <TableHead>Entry</TableHead><TableHead>Exit</TableHead><TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Charges</TableHead><TableHead className="text-right">Net</TableHead><TableHead>Exit reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(t?.trades ?? []).slice().reverse().map((x, i) => (
                <TableRow key={i}>
                  <TableCell className="font-medium">{x.option ?? x.symbol}</TableCell>
                  <TableCell><SideBadge side={x.option || x.direction === "LONG" ? "BUY" : "SELL"} /></TableCell>
                  <TableCell className="text-right">{x.qty}</TableCell>
                  {x.option ? (
                    <>
                      <TableCell>{time(x.entry_ts)} @ {price(x.premium_in ?? null)} <span className="text-muted-foreground text-xs">idx {price(x.entry_price)}</span></TableCell>
                      <TableCell>{time(x.exit_ts)} @ {price(x.premium_out ?? null)} <span className="text-muted-foreground text-xs">idx {price(x.exit_price)}</span></TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell>{time(x.entry_ts)} @ {price(x.entry_price)}</TableCell>
                      <TableCell>{time(x.exit_ts)} @ {price(x.exit_price)}</TableCell>
                    </>
                  )}
                  <TableCell className={cn("text-right", pnlClass(x.gross))}>{signedInr(x.gross)}</TableCell>
                  <TableCell className="text-muted-foreground text-right">{inr(x.charges)}</TableCell>
                  <TableCell className={cn("text-right font-medium", pnlClass(x.net))}>{signedInr(x.net)}</TableCell>
                  <TableCell className="text-muted-foreground">{x.exit_reason}</TableCell>
                </TableRow>
              ))}
              {!t?.trades?.length && <TableRow><TableCell colSpan={9} className="text-muted-foreground h-20 text-center">Closed round trips appear here.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="signals" className="m-0">
          <SignalsTab />
        </TabsContent>

        {extra && <TabsContent value={extra.value} className="m-0 p-4">{extra.content}</TabsContent>}

        <TabsContent value="days" className="m-0 p-4">
          {t ? <LiveDayCompare active={tab === "days"} /> : <p className="text-muted-foreground p-6 text-center text-sm">Start a replay day to compare it with previous days.</p>}
        </TabsContent>

        <TabsContent value="funds" className="m-0 p-4">
          {t ? (
            <div className="grid gap-4 md:grid-cols-3 *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card dark:*:data-[slot=card]:bg-card *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:shadow-xs">
              <Card>
                <CardHeader><CardDescription>Available margin</CardDescription><CardTitle className="num text-2xl font-semibold tabular-nums">{inr(t.funds.available_margin)}</CardTitle></CardHeader>
                <CardContent className="num text-muted-foreground space-y-2 text-sm">
                  <Row k="Opening balance" v={inr(t.funds.opening_balance)} />
                  <Row k="Used margin" v={inr(t.funds.used_margin)} />
                  <Row k="Blocked by open orders" v={inr(t.funds.blocked_margin)} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardDescription>Net P&L (after charges)</CardDescription><CardTitle className={cn("num text-2xl font-semibold tabular-nums", pnlClass(t.funds.net_pnl))}>{signedInr(t.funds.net_pnl)}</CardTitle></CardHeader>
                <CardContent className="num text-muted-foreground space-y-2 text-sm">
                  <Row k="Realised" v={signedInr(t.funds.realized_pnl)} />
                  <Row k="Unrealised (MTM)" v={signedInr(t.funds.unrealized_pnl)} />
                  <Row k="Account value" v={inr(t.funds.equity)} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardDescription>Charges paid</CardDescription><CardTitle className="num text-2xl font-semibold tabular-nums">{inr(t.funds.charges.total)}</CardTitle></CardHeader>
                <CardContent className="num text-muted-foreground space-y-2 text-sm">
                  <Row k="Brokerage" v={inr(t.funds.charges.brokerage)} />
                  <Row k="STT" v={inr(t.funds.charges.stt)} />
                  <Row k="Exchange txn + SEBI" v={inr(t.funds.charges.txn + t.funds.charges.sebi)} />
                  <Row k="Stamp duty" v={inr(t.funds.charges.stamp)} />
                  <Row k="GST" v={inr(t.funds.charges.gst)} />
                </CardContent>
              </Card>
            </div>
          ) : (
            <p className="text-muted-foreground p-6 text-center text-sm">Start a replay day to see funds.</p>
          )}
        </TabsContent>
      </ScrollArea>
    </Tabs>
  )
}

function LiveDayCompare({ active }: { active: boolean }) {
  const t = useReplay()
  const [days, setDays] = React.useState<DaySummary[]>([])
  const bucket = t ? `${t.date}-${Math.floor(t.minute / 5)}` : ""
  React.useEffect(() => {
    if (!active || !bucket) return
    api<DaySummary[]>("/replay/days?n=11").then(setDays).catch(() => {})
  }, [active, bucket])
  return days.length ? <DayCompare days={days} live /> : <p className="text-muted-foreground p-6 text-center text-sm">Press Play or Step: today&apos;s running numbers appear after the first minute.</p>
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><span>{k}</span><span className="text-foreground">{v}</span></div>
}
