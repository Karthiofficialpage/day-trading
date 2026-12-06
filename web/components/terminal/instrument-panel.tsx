"use client"

import * as React from "react"
import { TrendingDown, TrendingUp } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Kbd } from "@/components/ui/kbd"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { api, type Quote } from "@/lib/api"
import { inr, pct, pnlClass, price, signedInr } from "@/lib/format"
import { useReplay } from "@/lib/replay-store"
import { DEFAULT_SESSIONS, parseSessions } from "@/lib/sessions"
import { useInstruments } from "@/lib/use-instruments"
import { cn } from "@/lib/utils"

export const SYMBOL = "NIFTY"

function Stat({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-muted-foreground text-xs">{k}</div>
      <div className={cn("num font-medium", className)}>{v}</div>
    </div>
  )
}

export function InstrumentPanel({ onTrade }: { onTrade: (side: "BUY" | "SELL") => void }) {
  const t = useReplay()
  const { bySymbol } = useInstruments()
  const ins = bySymbol[SYMBOL]
  const [snap, setSnap] = React.useState<Quote | null>(null)
  React.useEffect(() => {
    api<Record<string, Quote>>("/snapshot").then((s) => setSnap(s.NIFTY ?? null)).catch(() => {})
  }, [])

  const q: Partial<Quote> | null = t?.quotes?.[SYMBOL] ?? snap
  const up = (q?.change ?? 0) >= 0
  const lo = q?.low ?? null
  const hi = q?.high ?? null
  const rangePos = lo != null && hi != null && q?.ltp != null && hi > lo ? ((q.ltp - lo) / (hi - lo)) * 100 : null
  const marginPerLot = ins && q?.ltp ? q.ltp * ins.lot_size * (ins.margin_pct / 100) : null

  const clock = t ? new Date(t.clock) : null
  const minute = clock ? clock.getHours() * 60 + clock.getMinutes() : 0
  const sessions = parseSessions(DEFAULT_SESSIONS)
  const pos = t?.positions.find((p) => p.symbol === SYMBOL && p.qty)

  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-4 p-4">
        <Card className="@container/card">
          <CardHeader>
            <CardDescription>NIFTY 50 · NSE</CardDescription>
            <CardTitle className={cn("num text-3xl font-semibold tabular-nums", pnlClass(q?.change))}>{price(q?.ltp)}</CardTitle>
            {q?.change != null && (
              <CardAction>
                <Badge variant="outline" className={cn("num", up ? "text-profit" : "text-loss")}>
                  {up ? <TrendingUp /> : <TrendingDown />}
                  {pct(q.change_pct)}
                </Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Stat k="Open" v={price(q?.open)} />
              <Stat k="Prev. close" v={price(q?.prev_close)} />
              <Stat k="High" v={price(hi)} />
              <Stat k="Low" v={price(lo)} />
            </div>
            <div className="space-y-1.5">
              <div className="text-muted-foreground flex justify-between text-xs"><span>Day range</span><span className="num">{q?.change != null ? `${q.change > 0 ? "+" : ""}${q.change.toFixed(2)} pts` : ""}</span></div>
              <Progress value={rangePos ?? 0} className="h-1.5" />
            </div>
          </CardContent>
          <CardFooter className="grid grid-cols-2 gap-2">
            <Button className="bg-buy text-buy-foreground hover:bg-buy/90" onClick={() => onTrade("BUY")} disabled={!t}>
              Buy <Kbd className="bg-white/20 text-inherit">B</Kbd>
            </Button>
            <Button className="bg-sell text-sell-foreground hover:bg-sell/90" onClick={() => onTrade("SELL")} disabled={!t}>
              Sell <Kbd className="bg-white/20 text-inherit">S</Kbd>
            </Button>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Contract</CardTitle>
            <CardDescription>{ins?.contract === "UNITS" ? "Small size: single units at the index price, equity intraday rules, ₹1 a point per unit"
              : ins?.contract === "OPT" ? `ATM options: BUY a CE on a long, a PE on a short. 65 qty a lot, cost = premium × qty (₹${ins.premium ?? 100} × 65). Premium modelled, ₹${ins.point_value ?? 0.5} per index point`
              : "Traded as NIFTY futures at the index price, ₹65 a point per lot"}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <Stat k={ins?.contract === "UNITS" ? "Min qty" : "Lot size"} v={ins?.lot_size ?? "—"} />
            <Stat k="Tick" v={ins ? `₹${ins.tick}` : "—"} />
            <Stat k={ins?.contract === "UNITS" ? "Margin / unit" : ins?.contract === "OPT" ? "Premium / lot" : "Margin / lot"} v={inr(ins?.contract === "OPT" ? (ins.premium ?? 0) * ins.lot_size : marginPerLot, 0)} />
            <Stat k={ins?.contract === "OPT" ? "Premium" : "Margin %"} v={ins ? (ins.contract === "OPT" ? `₹${ins.premium}` : `${ins.margin_pct}%`) : "—"} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sessions</CardTitle>
            <CardDescription>Strategy windows for the day</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {sessions.map((s, i) => {
              const p = Math.max(0, Math.min(100, ((minute - s.start) / (s.end - s.start)) * 100))
              const live = t && minute >= s.start && minute < s.end
              return (
                <div key={s.name} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">Session {i + 1}</span>
                    <span className="num text-muted-foreground flex items-center gap-2 text-xs">
                      {s.label}
                      {live && <Badge variant="secondary">Live</Badge>}
                    </span>
                  </div>
                  <Progress value={t ? p : 0} className="h-1.5" />
                </div>
              )
            })}
          </CardContent>
        </Card>

        {t && (
          <Card>
            <CardHeader>
              <CardDescription>Day P&amp;L (after charges)</CardDescription>
              <CardTitle className={cn("num text-2xl font-semibold tabular-nums", pnlClass(t.funds.net_pnl))}>{signedInr(t.funds.net_pnl)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Open position</span>
                <span className={cn("num font-medium", pos ? (pos.qty > 0 ? "text-buy" : "text-sell") : "")}>{pos ? `${pos.qty > 0 ? "Long" : "Short"} ${Math.abs(pos.qty)}` : "Flat"}</span>
              </div>
              <Separator />
              <div className="flex justify-between"><span className="text-muted-foreground">Closed trades</span><span className="num font-medium">{t.trades.length}</span></div>
              <Separator />
              <div className="flex justify-between"><span className="text-muted-foreground">Charges</span><span className="num font-medium">{inr(t.funds.charges.total)}</span></div>
              <Separator />
              <div className="flex justify-between"><span className="text-muted-foreground">Available margin</span><span className="num font-medium">{inr(t.funds.available_margin)}</span></div>
            </CardContent>
          </Card>
        )}
      </div>
    </ScrollArea>
  )
}
