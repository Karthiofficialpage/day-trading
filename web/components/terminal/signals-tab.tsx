"use client"

import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { price } from "@/lib/format"
import { selectTrade, usePlan, useSelectedTrade, type PredictionBlock, type StrategySignal } from "@/lib/toolbox"
import { cn } from "@/lib/utils"

const OUT: Record<string, { label: string; cls: string }> = {
  right: { label: "✓ Right", cls: "bg-profit-muted text-profit" },
  wrong: { label: "✗ Wrong", cls: "bg-loss-muted text-loss" },
  open: { label: "○ Open at 15:20", cls: "text-muted-foreground" },
  pending: { label: "… Running", cls: "text-buy border-buy/40" },
}
const pts = (v?: number) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}`)

function Stat({ k, v, cls }: { k: string; v: React.ReactNode; cls?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-muted-foreground text-xs">{k}</span>
      <span className={cn("num text-base font-medium", cls)}>{v}</span>
    </div>
  )
}

function Score({ b }: { b?: PredictionBlock }) {
  if (!b) return null
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-2">
      <Stat k="Accuracy (right ÷ decided)" v={b.accuracy == null ? "—" : `${b.accuracy}%`} cls={b.accuracy == null ? "" : b.accuracy >= 50 ? "text-profit" : "text-loss"} />
      <Stat k="Right" v={b.right} cls="text-profit" />
      <Stat k="Wrong" v={b.wrong} cls="text-loss" />
      <Stat k="Open at 15:20" v={b.open} />
      <Stat k="Running" v={b.pending} />
      <Stat k="Points if all followed" v={pts(b.points)} cls={b.points >= 0 ? "text-profit" : "text-loss"} />
      <Stat k="Avg best / worst move" v={`${pts(b.avg_mfe ?? undefined)} / ${b.avg_mae == null ? "—" : `−${b.avg_mae.toFixed(1)}`}`} />
    </div>
  )
}

/** Every prediction (E1 and value area) on the chart: what it predicted, whether it was taken, and whether it was right. */
export function SignalsTab() {
  const plan = usePlan()
  const picked = useSelectedTrade()
  const tradeOf = (s: StrategySignal) => plan.trades.find((t) => t.signal_ts === s.closed_at)
  const [which, setWhich] = React.useState<"entered" | "all" | "skipped">("entered")
  const list: StrategySignal[] = plan.signals.filter((s) => which === "all" || (which === "entered") === (s.status === "entered")).slice().reverse()
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-4 border-b px-4 py-3">
        <ToggleGroup type="single" size="sm" variant="outline" value={which} onValueChange={(v) => v && setWhich(v as typeof which)}>
          <ToggleGroupItem value="entered">Taken</ToggleGroupItem>
          <ToggleGroupItem value="skipped">Skipped</ToggleGroupItem>
          <ToggleGroupItem value="all">All</ToggleGroupItem>
        </ToggleGroup>
        <Score b={plan.predictions?.[which]} />
      </div>
      {!list.length ? (
        <Empty className="py-8">
          <EmptyHeader>
            <EmptyTitle>No signals yet</EmptyTitle>
            <EmptyDescription>Signals appear once a candle closes 15+ points past a level (E1), or rejects or breaks the value area (V1–V4). Turn them on in the chart toolbar.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Prediction</TableHead>
              <TableHead className="text-right">Close</TableHead>
              <TableHead className="text-right">Target</TableHead>
              <TableHead className="text-right">Stop</TableHead>
              <TableHead>Taken?</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Points</TableHead>
              <TableHead className="text-right">Best / worst</TableHead>
              <TableHead className="text-right">Took</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((s) => {
              const o = s.outcome ? OUT[s.outcome] : null
              return (
                <TableRow key={s.closed_at + s.side}
                  className={cn(tradeOf(s) && "cursor-pointer", tradeOf(s)?.entry_ts === picked && "bg-muted")}
                  onClick={() => { const t = tradeOf(s); if (t) selectTrade(t.entry_ts === picked ? null : t.entry_ts, true) }}>
                  <TableCell className="num">{s.closed_at.slice(5, 10)} {s.closed_at.slice(11, 16)}</TableCell>
                  <TableCell>
                    <span className={s.side === "BUY" ? "text-buy" : "text-sell"}>{s.side === "BUY" ? "▲ Up" : "▼ Down"}</span>
                    <span className="text-muted-foreground"> {s.rule.startsWith("V") ? `${s.rule} at` : "past"} {price(s.level)}</span>
                  </TableCell>
                  <TableCell className="num text-right">{price(s.close)}</TableCell>
                  <TableCell className="num text-right">{s.target != null ? price(s.target) : "—"}</TableCell>
                  <TableCell className="num text-right">{price(s.stop)}</TableCell>
                  <TableCell>
                    {s.status === "entered" ? <Badge variant="secondary">Taken</Badge> : <span className="text-muted-foreground text-xs">Skipped: {s.reason ?? s.status}</span>}
                  </TableCell>
                  <TableCell>{o && <Badge variant="outline" className={cn("border-transparent", o.cls)}>{o.label}</Badge>}</TableCell>
                  <TableCell className={cn("num text-right", (s.outcome_points ?? 0) >= 0 ? "text-profit" : "text-loss")}>{pts(s.outcome_points)}</TableCell>
                  <TableCell className="num text-muted-foreground text-right">{pts(s.mfe)} / {s.mae != null ? `−${s.mae.toFixed(1)}` : "—"}</TableCell>
                  <TableCell className="num text-muted-foreground text-right">{s.minutes != null ? `${s.minutes} min` : "—"}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
