"use client"

import * as React from "react"
import { ChevronDown, LineChart } from "lucide-react"

import { CandleChart, type ChartHandle, type Overlay, type PriceLineSpec } from "@/components/charts/candle-chart"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { startReplay } from "@/components/terminal/replay-controls"
import { api, type Bar, type LinePoint, type Marker } from "@/lib/api"
import { bucket, isoToChart } from "@/lib/chart-time"
import { pct, pnlClass, price } from "@/lib/format"
import { onBar, useReplay } from "@/lib/replay-store"
import { DEFAULT_SESSIONS } from "@/lib/sessions"
import { useInstruments } from "@/lib/use-instruments"
import { cn } from "@/lib/utils"

const TFS = ["1m", "3m", "5m", "15m", "1h"]
const INDICATORS = [
  { key: "ema:9", label: "EMA 9" },
  { key: "ema:20", label: "EMA 20" },
  { key: "ema:50", label: "EMA 50" },
  { key: "vwap", label: "VWAP" },
  { key: "supertrend", label: "Supertrend (10, 3)" },
]

export function ChartPanel({ symbol }: { symbol: string }) {
  const t = useReplay()
  const { bySymbol } = useInstruments()
  const [tf, setTf] = React.useState("1m")
  const [inds, setInds] = React.useState<string[]>(["vwap", "ema:20"])
  const [bars, setBars] = React.useState<Bar[]>([])
  const [ov, setOv] = React.useState<Record<string, LinePoint[]>>({})
  const [loading, setLoading] = React.useState(true)
  const handle = React.useRef<ChartHandle | null>(null)
  const live = React.useRef<Bar | null>(null)
  const replayOn = !!t
  const replayDate = t?.date
  const [reloadKey, setReloadKey] = React.useState(0)

  React.useEffect(() => {
    let off = false
    setLoading(true)
    const q = `tf=${tf}&indicators=${encodeURIComponent(inds.join(","))}`
    const url = replayOn ? `/replay/bars/${encodeURIComponent(symbol)}?${q}` : `/bars/${encodeURIComponent(symbol)}?${q}`
    api<{ bars: Bar[]; overlays: Record<string, LinePoint[]> }>(url)
      .then((r) => {
        if (off) return
        setBars(r.bars)
        setOv(r.overlays)
        live.current = r.bars.at(-1) ?? null
      })
      .catch(() => !off && setBars([]))
      .finally(() => !off && setLoading(false))
    return () => {
      off = true
    }
  }, [symbol, tf, inds, replayOn, replayDate, reloadKey])

  // reload history when the replay clock jumps (Jump menu, new day)
  const minute = t?.minute
  const lastMinute = React.useRef<number | undefined>(undefined)
  React.useEffect(() => {
    if (minute == null) return
    const prev = lastMinute.current
    lastMinute.current = minute
    if (prev != null && Math.abs(minute - prev) > 1) setReloadKey((k) => k + 1)
  }, [minute])

  // live candles while the replay plays
  React.useEffect(
    () =>
      onBar((sym, b) => {
        if (sym !== symbol) return
        const bt = bucket(b.time, tf)
        const cur = live.current
        if (cur && cur.time === bt) {
          live.current = { ...cur, high: Math.max(cur.high, b.high), low: Math.min(cur.low, b.low), close: b.close, volume: (cur.volume ?? 0) + (b.volume ?? 0) }
        } else {
          live.current = { ...b, time: bt }
          if (inds.length && cur) setReloadKey((k) => k + 1) // refresh overlays on each new candle
        }
        handle.current?.update(live.current)
      }),
    [symbol, tf, inds.length],
  )

  // markers from executed replay orders, price lines from positions and pending orders
  const orders = t?.orders
  const markers: Marker[] = React.useMemo(
    () =>
      (orders ?? [])
        .filter((o) => o.symbol === symbol && o.status === "COMPLETE" && o.updated_at)
        .map((o) => {
          const buy = o.side === "BUY"
          return {
            time: bucket(isoToChart(o.updated_at!) - 60, tf),
            position: buy ? "belowBar" : "aboveBar",
            shape: buy ? "arrowUp" : "arrowDown",
            kind: "entry",
            text: `${o.side} ${o.qty} @ ${price(o.avg_price)}${o.tag !== "manual" ? ` (${o.tag})` : ""}`,
            price: o.avg_price,
          } as Marker
        })
        .sort((a, b) => a.time - b.time),
    [orders, symbol, tf],
  )
  const positions = t?.positions
  const priceLines: PriceLineSpec[] = React.useMemo(() => {
    const out: PriceLineSpec[] = []
    for (const p of positions ?? []) {
      if (p.symbol === symbol && p.qty) {
        out.push({ price: p.avg_price, color: p.qty > 0 ? "buy" : "sell", title: `${p.qty > 0 ? "LONG" : "SHORT"} ${Math.abs(p.qty)} · ${p.unrealized >= 0 ? "+" : ""}₹${p.unrealized.toFixed(0)}` })
      }
    }
    for (const o of orders ?? []) {
      if (o.symbol === symbol && (o.status === "OPEN" || o.status === "TRIGGER PENDING")) {
        const px = o.trigger ?? o.price
        if (px) out.push({ price: px, color: "muted", dashed: true, title: `${o.side} ${o.order_type} ${o.qty}` })
      }
    }
    return out
  }, [positions, orders, symbol])

  const overlays: Overlay[] = INDICATORS.filter((i) => inds.includes(i.key) && ov[i.key]).map((i) => ({ key: i.key, label: i.label, data: ov[i.key] }))
  const ins = bySymbol[symbol]
  const q = t?.quotes?.[symbol]

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-2">
        <div className="flex items-baseline gap-2">
          <span className="font-semibold">NIFTY 50</span>
          <Badge variant="secondary">FUT · lot {ins?.lot_size ?? 65}</Badge>
          {q && (
            <span className={cn("num text-sm", pnlClass(q.change))}>
              {price(q.ltp)} <span className="text-xs">{pct(q.change_pct)}</span>
            </span>
          )}
        </div>
        <ToggleGroup type="single" size="sm" variant="outline" value={tf} onValueChange={(v) => v && setTf(v)} className="ml-auto">
          {TFS.map((x) => (
            <ToggleGroupItem key={x} value={x} className="px-3">{x}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm"><LineChart /> Indicators <ChevronDown /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Overlays</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {INDICATORS.map((i) => (
              <DropdownMenuCheckboxItem key={i.key} checked={inds.includes(i.key)} onSelect={(e) => e.preventDefault()}
                onCheckedChange={(c) => setInds((s) => (c ? [...s, i.key] : s.filter((x) => x !== i.key)))}>
                {i.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="relative min-h-0 flex-1">
        {loading && !bars.length ? (
          <div className="space-y-3 p-6"><Skeleton className="h-6 w-48" /><Skeleton className="h-[60%] w-full" /></div>
        ) : !bars.length ? (
          <div className="text-muted-foreground grid h-full place-items-center text-sm">
            {replayOn ? "Waiting for the first bar. Press Play or Step." : "No data yet. Add a CSV on the Data page."}
          </div>
        ) : null}
        <CandleChart
          className={cn(!bars.length && "invisible")}
          bars={bars}
          overlays={overlays}
          markers={markers}
          priceLines={priceLines}
          sessions={tf === "1h" ? undefined : DEFAULT_SESSIONS}
          handleRef={handle}
          showVolume
          tools
          storageKey={symbol}
          onCut={(time) => {
            const d = new Date(time * 1000)
            const day = d.toISOString().slice(0, 10)
            const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
            startReplay(day, t?.funds.opening_balance ?? 200000, false, hhmm)
          }}
          lotSize={ins?.lot_size ?? 65}
        />
      </div>
    </div>
  )
}
