"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { CandlestickChart, ExternalLink, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, type Quote } from "@/lib/api"
import { pct, pnlClass, price } from "@/lib/format"
import { useReplay, useReplayConnected } from "@/lib/replay-store"
import { sessionStatus } from "@/lib/sessions"
import { cn } from "@/lib/utils"

const NAV = [
  { href: "/", label: "Terminal" },
  { href: "/practice", label: "Practice" },
  { href: "/journal", label: "Journal" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/lab", label: "Lab" },
  { href: "/results", label: "Results" },
  { href: "/compare", label: "Compare" },
  { href: "/strategy", label: "Strategy" },
  { href: "/glossary", label: "Glossary" },
  { href: "/data", label: "Data" },
]

export function TopBar() {
  const path = usePathname()
  const tick = useReplay()
  const connected = useReplayConnected()
  const { resolvedTheme, setTheme } = useTheme()
  const [snap, setSnap] = React.useState<Quote | null>(null)

  React.useEffect(() => {
    api<Record<string, Quote>>("/snapshot").then((s) => setSnap(s.NIFTY ?? null)).catch(() => {})
  }, [])

  const q = tick?.quotes?.NIFTY ?? snap
  const clock = tick ? new Date(tick.clock) : null
  const minute = clock ? clock.getHours() * 60 + clock.getMinutes() : 0
  const status = tick ? sessionStatus(minute) : null
  const active = NAV.find((n) => (n.href === "/" ? path === "/" : path.startsWith(n.href)))?.href ?? "/"

  return (
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-40 flex h-14 shrink-0 items-center gap-4 border-b px-4 backdrop-blur lg:px-6">
      <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold whitespace-nowrap">
        <span className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-md">
          <CandlestickChart className="size-4" />
        </span>
        <span className="hidden xl:inline">Strategy Lab</span>
      </Link>
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <div className="num flex items-baseline gap-2 text-sm whitespace-nowrap">
        <span className="font-medium">NIFTY 50</span>
        <span className={cn("font-semibold", pnlClass(q?.change))}>{price(q?.ltp)}</span>
        {q?.change != null && (
          <span className={cn("text-xs", pnlClass(q.change))}>
            {q.change > 0 ? "+" : ""}
            {q.change.toFixed(2)} ({pct(q.change_pct)})
          </span>
        )}
      </div>

      <Tabs value={active} className="mx-auto">
        <TabsList>
          {NAV.map((n) => (
            <TabsTrigger key={n.href} value={n.href} asChild className="px-3">
              <Link href={n.href}>{n.label}</Link>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="flex shrink-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" asChild>
              <a href={process.env.NEXT_PUBLIC_MARKET_LAB_URL || "http://localhost:8820"} target="_blank" rel="noreferrer">Market Lab <ExternalLink /></a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>The Market Lab dashboard (Smart Money, Sector Map, swing backtests) on port 8820. Start it with market-lab/run.sh.</TooltipContent>
        </Tooltip>
        {tick && clock && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge variant="outline" className="num gap-1.5 whitespace-nowrap">
                <span className={cn("size-1.5 rounded-full", status?.active ? "bg-profit" : "bg-muted-foreground")} />
                {clock.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}{" "}
                {clock.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}
                <span className="text-muted-foreground hidden 2xl:inline">· {status?.label}</span>
              </Badge>
            </TooltipTrigger>
            <TooltipContent>Replay clock (IST) · {status?.label}</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={cn("size-2 rounded-full", connected ? "bg-profit" : "bg-loss")} />
          </TooltipTrigger>
          <TooltipContent>{connected ? "Engine connected" : "Engine offline: run the start script"}</TooltipContent>
        </Tooltip>
        <Button variant="ghost" size="icon" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          <Sun className="dark:hidden" />
          <Moon className="hidden dark:block" />
          <span className="sr-only">Toggle theme</span>
        </Button>
      </div>
    </header>
  )
}
