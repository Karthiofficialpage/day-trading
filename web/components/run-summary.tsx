"use client"

import { Kpi, KpiGrid, TableFrame, trendOf } from "@/components/perf/kpi"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Group, RunDetail } from "@/lib/api"
import { inr, inrShort, pct, pnlClass, signedInr } from "@/lib/format"
import { cn } from "@/lib/utils"

export function RunKpis({ run }: { run: RunDetail }) {
  const s = run.summary
  return (
    <KpiGrid>
      <Kpi label="Net P&L" value={signedInr(s.net, 0)} valueClass={pnlClass(s.net)} trend={trendOf(s.net, pct(s.return_pct))}
        footer={`Ending capital ${inr(s.ending_capital, 0)}`} sub={`Started with ${inrShort(s.capital)}`} />
      <Kpi label="Win rate" value={s.win_rate != null ? `${s.win_rate.toFixed(1)}%` : "—"}
        footer={`${s.trades} trades · ${s.wins ?? 0} won, ${s.losses ?? 0} lost`}
        sub={s.avg_win != null ? `Avg win ${inrShort(s.avg_win)} · avg loss ${inrShort(s.avg_loss)}` : undefined} />
      <Kpi label="Profit factor" value={s.profit_factor?.toFixed(2) ?? "—"} trend={s.profit_factor != null ? { value: s.profit_factor >= 1 ? "edge" : "no edge", up: s.profit_factor >= 1 } : null}
        footer={s.expectancy != null ? `Expectancy ${signedInr(s.expectancy, 0)} / trade` : undefined}
        sub={s.sharpe != null ? `Sharpe ${s.sharpe.toFixed(2)}` : undefined} />
      <Kpi label="Max drawdown" value={signedInr(s.max_drawdown, 0)} valueClass="text-loss"
        footer={`${Math.abs(s.max_drawdown_pct ?? 0).toFixed(1)}% from peak`}
        sub={`${s.max_consecutive_losses ?? 0} losses in a row · charges ${inrShort(s.charges)}`} />
    </KpiGrid>
  )
}

export function GroupTable({ title, rows, keyLabel }: { title: string; rows: Group[]; keyLabel: string }) {
  if (!rows?.length) return null
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        <TableFrame>
        <Table className="num">
          <TableHeader>
            <TableRow>
              <TableHead>{keyLabel}</TableHead><TableHead className="text-right">Trades</TableHead><TableHead className="text-right">Win %</TableHead>
              <TableHead className="text-right">PF</TableHead><TableHead className="text-right">Charges</TableHead><TableHead className="text-right">Net</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-medium">{r.key}</TableCell>
                <TableCell className="text-right">{r.trades}</TableCell>
                <TableCell className="text-right">{r.win_rate?.toFixed(0)}%</TableCell>
                <TableCell className="text-right">{r.profit_factor?.toFixed(2) ?? "—"}</TableCell>
                <TableCell className="text-muted-foreground text-right">{inr(r.charges, 0)}</TableCell>
                <TableCell className={cn("text-right font-medium", pnlClass(r.net))}>{signedInr(r.net, 0)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableFrame>
      </CardContent>
    </Card>
  )
}

export function RunHeader({ run }: { run: RunDetail }) {
  const c = run.config
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold">{c.name || run.strategy.name}</span>
      <Badge variant="secondary">{run.strategy.name}</Badge>
      <Badge variant="outline">{c.timeframe}</Badge>
      <Badge variant="outline">{c.sessions === "all" ? "full day" : c.sessions}</Badge>
      <Badge variant="outline" className="num">{c.start} → {c.end}</Badge>
      {c.sizing && <Badge variant="outline">{c.sizing === "risk_pct" ? `risk ${c.sizing_value}%/trade` : c.sizing === "fixed_qty" ? `${c.sizing_value} qty/lots` : `${c.sizing_value}% capital`}</Badge>}
    </div>
  )
}
