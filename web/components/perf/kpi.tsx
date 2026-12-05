import type * as React from "react"
import { TrendingDown, TrendingUp } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"

/** Grid wrapper that gives KPI cards the shadcn dashboard look (subtle gradient, xs shadow). */
export function KpiGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4",
        "*:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card dark:*:data-[slot=card]:bg-card *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:shadow-xs",
        className,
      )}
    >
      {children}
    </div>
  )
}

/** shadcn "section card": description, big number, trend badge, two-line footer. */
export function Kpi({
  label,
  value,
  valueClass,
  trend,
  footer,
  sub,
}: {
  label: string
  value: React.ReactNode
  valueClass?: string
  trend?: { value: string; up: boolean } | null
  footer?: React.ReactNode
  sub?: React.ReactNode
}) {
  return (
    <Card className="@container/card">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className={cn("num text-2xl font-semibold whitespace-nowrap tabular-nums @[250px]/card:text-3xl", valueClass)}>{value}</CardTitle>
        {trend && (
          <CardAction>
            <Badge variant="outline" className={cn("num", trend.up ? "text-profit" : "text-loss")}>
              {trend.up ? <TrendingUp /> : <TrendingDown />}
              {trend.value}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      {(footer != null || sub != null) && (
        <CardFooter className="flex-col items-start gap-1.5 text-sm">
          {footer != null && <div className="line-clamp-1 flex gap-2 font-medium">{footer}</div>}
          {sub != null && <div className="num text-muted-foreground">{sub}</div>}
        </CardFooter>
      )}
    </Card>
  )
}

/** Rounded, bordered table frame used inside cards (shadcn data-table look). */
export function TableFrame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-lg border [&_thead]:bg-muted [&_th]:text-muted-foreground", className)}>
      {children}
    </div>
  )
}

export const trendOf = (v: number | null | undefined, text: string) => (v == null || v === 0 ? null : { value: text, up: v > 0 })
