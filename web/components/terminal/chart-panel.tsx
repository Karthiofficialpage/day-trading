"use client"

import * as React from "react"
import { ChevronDown, LineChart } from "lucide-react"

import { CandleChart, type ChartHandle, type Overlay, type PriceLineSpec } from "@/components/charts/candle-chart"
import { LayersBar } from "@/components/charts/layers-bar"
import { renderOpeningLines, renderSrZones, renderTrades, tradeNumbers, type LayerCtx } from "@/components/charts/opening-lines"
import { renderValueArea, type ValueProfile } from "@/components/charts/value-area"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ReplayBar, startReplay } from "@/components/terminal/replay-controls"
import { api, type Bar, type LinePoint, type Marker } from "@/lib/api"
import { bucket, isoToChart } from "@/lib/chart-time"
import { pct, pnlClass, price } from "@/lib/format"
import { onBar, useReplay } from "@/lib/replay-store"
import { DEFAULT_SESSIONS } from "@/lib/sessions"
import { TradeDetails } from "@/components/terminal/trade-details"

/** Calendar days of history the chart loads at first, per candle size (the engine's default too). */
const HISTORY_DAYS: Record<string, number> = { "1m": 3, "3m": 7, "5m": 10, "10m": 20, "15m": 30, "30m": 60, "1h": 120, D: 400 }
import { engineRules, publishOpening, publishPlan, selectTrade, useScrollAsk, useSelectedTrade, useToolbox, type OpeningSetup, type StrategyPlan } from "@/lib/toolbox"
import { useInstruments } from "@/lib/use-instruments"
import { cn } from "@/lib/utils"

const TFS = ["1m", "3m", "5m", "15m", "1h"]
const TF_MINUTES: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "1h": 60 }
const TF_SECONDS: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "1h": 3600 }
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
  // a day we only have TradingView 5-minute bars for: no 1m / 3m candles
  const barMin = t?.bar_minutes ?? 1
  const tooSmall = (x: string) => barMin > 1 && (TF_MINUTES[x] ?? 1) < barMin
  React.useEffect(() => {
    if (tooSmall(tf)) setTf("5m")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barMin, tf])
  const [inds, setInds] = React.useState<string[]>(["vwap", "ema:20"])
  const [bars, setBars] = React.useState<Bar[]>([])
  const [ov, setOv] = React.useState<Record<string, LinePoint[]>>({})
  const [loading, setLoading] = React.useState(true)
  const handle = React.useRef<ChartHandle | null>(null)
  const live = React.useRef<Bar | null>(null)
  const replayOn = !!t
  const replayDate = t?.date
  const [reloadKey, setReloadKey] = React.useState(0)
  const [cutting, setCutting] = React.useState(false)

  // scrolling to the left edge loads older days: each step asks for one more window of history
  const [older, setOlder] = React.useState(0)
  const olderBusy = React.useRef(false)
  const olderDone = React.useRef(false)
  React.useEffect(() => {
    setOlder(0)
    olderDone.current = false
  }, [symbol, tf, replayOn])
  const loadOlder = React.useCallback(() => {
    if (olderBusy.current || olderDone.current) return
    olderBusy.current = true
    setOlder((n) => n + 1)
  }, [])

  React.useEffect(() => {
    let off = false
    if (!older) setLoading(true)
    const back = HISTORY_DAYS[tf] ?? 10
    const q = `tf=${tf}&indicators=${encodeURIComponent(inds.join(","))}${older && !replayOn ? `&days=${back * (older + 1)}` : ""}`
    const url = replayOn ? `/replay/bars/${encodeURIComponent(symbol)}?${q}` : `/bars/${encodeURIComponent(symbol)}?${q}`
    api<{ bars: Bar[]; overlays: Record<string, LinePoint[]> }>(url)
      .then((r) => {
        if (off) return
        setBars((prev) => {
          if (older && prev.length && r.bars[0]?.time >= prev[0].time) olderDone.current = true   // nothing older
          return r.bars
        })
        setOv(r.overlays)
        live.current = r.bars.at(-1) ?? null
      })
      .catch(() => !off && setBars([]))
      .finally(() => {
        olderBusy.current = false
        if (!off) setLoading(false)
      })
    return () => {
      off = true
    }
  }, [symbol, tf, inds, replayOn, replayDate, reloadKey, older])

  // our strategy's opening lines (starting line per day) from the engine
  const box = useToolbox()
  const [setups, setSetups] = React.useState<OpeningSetup[]>([])
  const firstDay = bars[0] ? new Date(bars[0].time * 1000).toISOString().slice(0, 10) : null
  const lastDay = bars.length ? new Date(bars[bars.length - 1].time * 1000).toISOString().slice(0, 10) : null
  const openingKnown = (t?.minute ?? 0) >= 555 + 2 * barMin // both opening candles have closed (09:17, or 09:25 on a 5-minute day)
  React.useEffect(() => {
    if (!box.opening.enabled || !firstDay) return
    let off = false
    const url = replayOn ? `/opening-lines/${encodeURIComponent(symbol)}?replay=true` : `/opening-lines/${encodeURIComponent(symbol)}?start=${firstDay}&end=${lastDay}`
    api<OpeningSetup[]>(url).then((r) => !off && setSetups(r)).catch(() => !off && setSetups([]))
    return () => {
      off = true
    }
  }, [symbol, box.opening.enabled, firstDay, lastDay, replayOn, replayDate, openingKnown])
  const lastClose = bars.at(-1)?.close ?? null
  React.useEffect(() => publishOpening(setups, lastClose), [setups, lastClose])
  // entry / exit rules: what they did on these bars (signals, trades, points), from the engine
  const rulesJson = JSON.stringify(engineRules(box))
  const [plan, setPlan] = React.useState<StrategyPlan>({ signals: [], trades: [] })
  React.useEffect(() => publishPlan(plan), [plan])
  const tradeOn = box.opening.enabled && (box.trade.e1 || box.trade.va || box.trade.zones || box.trade.skipped || box.trade.paths || box.trade.srZones || box.trade.scalp || box.trade.lb)
  // value area: the profile each day trades against
  const vaOn = box.opening.enabled && (box.trade.vaLines || box.trade.vaBars)
  const { vaBucket, vaPct, vaMode } = box.trade
  const [profiles, setProfiles] = React.useState<ValueProfile[]>([])
  React.useEffect(() => {
    if (!vaOn || !firstDay) return
    let off = false
    const q = `bucket=${vaBucket}&pct=${vaPct}&mode=${vaMode}`
    const url = replayOn ? `/value-area/${encodeURIComponent(symbol)}?replay=true&${q}` : `/value-area/${encodeURIComponent(symbol)}?start=${firstDay}&end=${lastDay}&${q}`
    api<ValueProfile[]>(url).then((r) => !off && setProfiles(r)).catch(() => !off && setProfiles([]))
    return () => {
      off = true
    }
    // developing profile in replay: refresh every 5 minutes
  }, [symbol, vaOn, vaBucket, vaPct, vaMode, firstDay, lastDay, replayOn, replayDate, replayOn && vaMode === "developing" ? Math.floor((t?.minute ?? 0) / 5) : 0])
  const barCount = bars.length
  React.useEffect(() => {
    if (!tradeOn || !firstDay) return
    let off = false
    const q = `rules=${encodeURIComponent(rulesJson)}`
    const url = replayOn ? `/opening-lines/${encodeURIComponent(symbol)}/trades?replay=true&${q}` : `/opening-lines/${encodeURIComponent(symbol)}/trades?start=${firstDay}&end=${lastDay}&${q}`
    const id = setTimeout(() => {
      api<StrategyPlan>(url).then((r) => !off && setPlan(r)).catch(() => {})
    }, 150)
    return () => {
      off = true
      clearTimeout(id)
    }
    // replay: refresh as candles arrive (barCount) so new signals show up
  }, [symbol, tradeOn, rulesJson, firstDay, lastDay, replayOn, replayDate, replayOn ? t?.minute : barCount])
  const opening = box.opening
  const trade = box.trade
  // replay: the day being traded fills the time axis from 09:15 to 15:30
  const focus = React.useMemo(
    () => (replayOn && replayDate ? { day: Math.floor(Date.parse(`${replayDate}T00:00:00Z`) / 86400000), step: TF_SECONDS[tf] ?? 60 } : undefined),
    [replayOn, replayDate, tf],
  )
  const picked = useSelectedTrade()
  const layers = React.useCallback(
    (ctx: LayerCtx) =>
      (vaOn ? renderValueArea(ctx, profiles, trade, !opening.allDays) : "") +
      renderOpeningLines(ctx, setups, opening) +
      (opening.enabled && trade.srZones ? renderSrZones(ctx, plan.sr_zones, !opening.allDays) : "") +
      (opening.enabled && (trade.e1 || trade.va || trade.zones || trade.skipped || trade.paths || trade.scalp || trade.lb) ? renderTrades(ctx, plan.trades, plan.signals, trade, !opening.allDays, picked) : ""),
    [setups, opening, plan, trade, picked, vaOn, profiles],
  )
  const nums = React.useMemo(() => tradeNumbers(plan.trades), [plan.trades])
  const pickedTrade = plan.trades.find((x) => x.entry_ts === picked)
  const pickedSignal = pickedTrade && plan.signals.find((x) => x.closed_at === pickedTrade.signal_ts)
  // picked from the Signals tab: bring it into view
  const scrollAsk = useScrollAsk()
  const pickedTime = pickedTrade?.entry_chart
  React.useEffect(() => {
    if (scrollAsk && pickedTime) handle.current?.scrollToTime(pickedTime)
  }, [scrollAsk, pickedTime])

  // reload history when the replay clock jumps or goes back (Jump menu, rewind, new day)
  const minute = t?.minute
  const lastMinute = React.useRef<number | undefined>(undefined)
  React.useEffect(() => {
    if (minute == null) return
    const prev = lastMinute.current
    lastMinute.current = minute
    if (prev != null && (minute < prev || minute - prev > 1)) setReloadKey((k) => k + 1) // jumped or went back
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
          <Badge variant="secondary">{ins?.contract === "UNITS" ? "Units · ₹1/pt" : ins?.contract === "OPT" ? `Options · ${ins.lot_size} qty × ₹${ins.premium}` : `FUT · lot ${ins?.lot_size ?? 65}`}</Badge>
          {barMin > 1 && <Badge variant="outline" title="No 1-minute data for this day: it plays TradingView's 5-minute bars, and the strategy runs on 5-minute candles (starting line from 09:15 and 09:20)">5-min data</Badge>}
          {q && (
            <span className={cn("num text-sm", pnlClass(q.change))}>
              {price(q.ltp)} <span className="text-xs">{pct(q.change_pct)}</span>
            </span>
          )}
        </div>
        <ToggleGroup type="single" size="sm" variant="outline" value={tf} onValueChange={(v) => v && setTf(v)} className="ml-auto">
          {TFS.map((x) => (
            <ToggleGroupItem key={x} value={x} className="px-3" disabled={tooSmall(x)}>{x}</ToggleGroupItem>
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
      <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 min-w-0 flex-1">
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
          markers={box.chart.trades ? markers : []}
          priceLines={box.chart.trades ? priceLines : []}
          sessions={tf === "1h" ? undefined : DEFAULT_SESSIONS}
          handleRef={handle}
          showVolume
          tools
          storageKey={symbol}
          cutting={cutting}
          onCutting={setCutting}
          onCut={(time) => {
            const d = new Date(time * 1000)
            const day = d.toISOString().slice(0, 10)
            const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
            startReplay(day, t?.funds.opening_balance ?? 10000, false, hhmm, t?.contract?.[symbol]?.contract)
          }}
          lotSize={ins?.lot_size ?? 65}
          layers={layers}
          candleCard={box.chart.candleCard}
          focus={focus}
          onNeedOlder={replayOn ? undefined : loadOlder}
          onLayerClick={(k) => k.startsWith("trade:") && selectTrade(k.slice(6) === picked ? null : k.slice(6))}
        />
        {pickedTrade && (
          <div className="absolute top-8 left-14 z-[5] max-h-[calc(100%-3rem)] overflow-auto">
            <TradeDetails trade={pickedTrade} n={nums.get(pickedTrade.entry_ts) ?? 0} signal={pickedSignal} onClose={() => selectTrade(null)} />
          </div>
        )}
      </div>
      <ReplayBar cutting={cutting} onCutting={setCutting} />
      </div>
      <LayersBar />
      </div>
    </div>
  )
}
