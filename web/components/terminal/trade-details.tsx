"use client"

import * as React from "react"
import { X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { price, signedInr } from "@/lib/format"
import type { StrategySignal, StrategyTrade } from "@/lib/toolbox"
import { cn } from "@/lib/utils"

const hm = (s?: string | null) => (s ? s.slice(11, 16) : "—")
const pts = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}`

function Row({ k, v, sub, cls }: { k: string; v: React.ReactNode; sub?: React.ReactNode; cls?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">
        <span className={cn("num font-medium", cls)}>{v}</span>
        {sub && <span className="text-muted-foreground num ml-1.5 text-xs">{sub}</span>}
      </span>
    </div>
  )
}

const OUTCOME: Record<string, [string, string]> = {
  right: ["✓ Prediction right", "text-profit"],
  wrong: ["✗ Prediction wrong", "text-loss"],
  open: ["○ Neither by 15:20", "text-muted-foreground"],
  pending: ["… Still running", "text-buy"],
}

/** Everything about one strategy trade: the signal, the plan, the fills, the result. */
export function TradeDetails({ trade, n, signal, onClose }: { trade: StrategyTrade; n: number; signal?: StrategySignal; onClose: () => void }) {
  const long = trade.direction === "LONG"
  const running = trade.exit_reason === "open"
  const d = long ? 1 : -1
  const slip = signal ? (trade.entry_price - signal.close) * d : null
  const mins = trade.exit_ts ? Math.round((Date.parse(trade.exit_ts) - Date.parse(trade.entry_ts)) / 60000) : null
  const toTarget = trade.target != null ? Math.abs(trade.target - trade.entry_price) : null
  const toStop = Math.abs(trade.entry_price - trade.stop)
  const res = running ? "" : trade.points >= 0 ? "text-profit" : "text-loss"
  return (
    <Card size="sm" className="w-80 shadow-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="font-mono">#{n}</span>
          <Badge variant="outline" className={cn("border-transparent", long ? "bg-buy/15 text-buy" : "bg-sell/15 text-sell")}>{long ? "▲ Long" : "▼ Short"}</Badge>
          <span className="text-muted-foreground text-xs font-normal">{trade.entry_ts.slice(0, 10)}</span>
        </CardTitle>
        <CardDescription>
          {trade.rule ?? "E1"} {trade.rule?.startsWith("V") ? "at" : "past"} {price(trade.level)} · {trade.qty} qty · {running ? "running" : trade.exit_reason.replace("OL ", "exit: ")}
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close details"><X /></Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-1.5">
        {signal && <Row k="Signal (candle close)" v={price(signal.close)} sub={hm(signal.closed_at)} />}
        <Row k="Entry fill" v={price(trade.entry_price)} sub={`${hm(trade.entry_ts)}${slip != null ? ` · ${slip >= 0 ? "+" : ""}${slip.toFixed(2)} vs close` : ""}`} />
        <Separator className="my-1" />
        <Row k="Target" v={trade.target != null ? price(trade.target) : "—"} sub={toTarget != null ? `${toTarget.toFixed(1)} pts away` : undefined} cls="text-profit" />
        <Row k="Stop" v={price(trade.stop)} sub={`${toStop.toFixed(1)} pts away`} cls="text-loss" />
        {trade.hard_stop != null && <Row k="Safety stop (while waiting)" v={price(trade.hard_stop)} />}
        {trade.ladder_steps?.map((st, i) => <Row key={st.time} k={i ? "Ladder again" : "Ladder: stop moved up"} v={price(st.stop)} sub={`${hm(st.time)} · next aim ${price(st.next_take)}`} cls="text-profit" />)}
        {toTarget != null && <Row k="Reward : risk" v={`1 : ${(toStop / Math.max(toTarget, 0.01)).toFixed(2)}`} sub={`${(toTarget / Math.max(toStop, 0.01)).toFixed(2)} R`} />}
        <Separator className="my-1" />
        <Row k={running ? "Now" : "Exit fill"} v={price(trade.exit_price)} sub={running ? "last close" : `${hm(trade.exit_ts)}${mins != null ? ` · ${mins} min` : ""}`} />
        <Row k="Points" v={pts(trade.points)} cls={res} />
        <Row k="Gross" v={signedInr(trade.gross)} cls={res} />
        <Row k="Charges" v={`−₹${trade.charges.toFixed(2)}`} />
        <Row k="Net" v={signedInr(trade.net)} cls={trade.net >= 0 ? "text-profit" : "text-loss"} />
      </CardContent>
      {signal?.outcome && (
        <CardFooter className="border-t">
          <div className="grid w-full gap-1">
            <Row k="" v={OUTCOME[signal.outcome][0]} cls={OUTCOME[signal.outcome][1]} sub={signal.minutes != null ? `in ${signal.minutes} min` : undefined} />
            <Row k="Best / worst move" v={`+${(signal.mfe ?? 0).toFixed(1)} / −${(signal.mae ?? 0).toFixed(1)}`} sub="from the close" />
          </div>
        </CardFooter>
      )}
    </Card>
  )
}
