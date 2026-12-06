"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Summary } from "@/lib/api"
import { cn } from "@/lib/utils"

const ROWS = [["entered", "Taken"], ["skipped", "Skipped"], ["all", "All signals"]] as const

/** How often the strategy's predictions were right, separate from how much money the trades made. */
export function PredictionCard({ summary }: { summary: Summary }) {
  const p = summary.predictions
  if (!p) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Prediction accuracy</CardTitle>
        <CardDescription>
          Each signal predicts the target is reached before the stop. Right = target first, wrong = stop first, open = neither by 15:20.
          Points are from the signal candle&apos;s close, before fills and charges.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Signals</TableHead>
              <TableHead className="text-right">Count</TableHead>
              <TableHead className="text-right">Right</TableHead>
              <TableHead className="text-right">Wrong</TableHead>
              <TableHead className="text-right">Open</TableHead>
              <TableHead className="text-right">Accuracy</TableHead>
              <TableHead className="text-right">Points</TableHead>
              <TableHead className="text-right">Avg best / worst</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ROWS.map(([k, label]) => {
              const b = p[k]
              return (
                <TableRow key={k}>
                  <TableCell className="font-medium">{label}</TableCell>
                  <TableCell className="num text-right">{b.total}</TableCell>
                  <TableCell className="num text-profit text-right">{b.right}</TableCell>
                  <TableCell className="num text-loss text-right">{b.wrong}</TableCell>
                  <TableCell className="num text-right">{b.open}</TableCell>
                  <TableCell className={cn("num text-right", b.accuracy != null && (b.accuracy >= 50 ? "text-profit" : "text-loss"))}>{b.accuracy == null ? "—" : `${b.accuracy}%`}</TableCell>
                  <TableCell className={cn("num text-right", b.points >= 0 ? "text-profit" : "text-loss")}>{b.points > 0 ? "+" : ""}{b.points.toFixed(1)}</TableCell>
                  <TableCell className="num text-muted-foreground text-right">+{(b.avg_mfe ?? 0).toFixed(1)} / −{(b.avg_mae ?? 0).toFixed(1)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
