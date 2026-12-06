"use client"
// Quick orders from the keyboard, like a broker's hotkeys:
//   ⌘/Ctrl+B  market BUY of the quick qty      ⌘/Ctrl+S  market SELL of the quick qty
//   ⌘/Ctrl+X  exit every open position (long or short) at market; its pending orders are cancelled
// The quick qty (lots, or units for small size) is kept in the browser.
import * as React from "react"
import { useSyncExternalStore } from "react"
import { Zap } from "lucide-react"
import { toast } from "sonner"

import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type Order, type Tick } from "@/lib/api"

const KEY = "nselab.quickQty"
const listeners = new Set<() => void>()
const read = () => {
  if (typeof window === "undefined") return 1
  const v = Number(localStorage.getItem(KEY) || 1)
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1
}
export function useQuickQty() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), read, () => 1)
}
export function setQuickQty(v: number) {
  localStorage.setItem(KEY, String(Math.max(1, Math.floor(v))))
  listeners.forEach((l) => l())
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

/** Market order of the quick qty. */
export async function quickOrder(t: Tick | null, symbol: string, side: "BUY" | "SELL") {
  if (!t) return toast.error("Start a replay day first, then trade.")
  if (t.finished) return toast.error("The day is over.")
  const lots = read()
  const c = t.contract?.[symbol]
  const lot = c && c.kind === "index" ? c.lot_size : 1
  try {
    const o = await api<Order>("/replay/orders", { method: "POST", json: { symbol, side, qty: lots * lot, order_type: "MARKET", product: "MIS" } })
    if (o.status === "REJECTED") toast.error(`Order rejected: ${o.reason}`)
    else toast.success(`${side} ${symbol} × ${lots} ${lot > 1 ? `lot${lots > 1 ? "s" : ""}` : `unit${lots > 1 ? "s" : ""}`} · market`, { description: "Quick order (keyboard)" })
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : "Order failed")
  }
}

/** Exit every open position, long or short. */
export async function exitAll(t: Tick | null) {
  const open = (t?.positions ?? []).filter((p) => p.qty)
  if (!open.length) return toast("No open position to exit.")
  try {
    for (const p of open) await api("/replay/positions/exit", { method: "POST", json: { symbol: p.symbol, product: p.product } })
    toast.success(`Exited ${open.map((p) => p.display).join(", ")}`, { description: "Quick exit (keyboard)" })
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : "Exit failed")
  }
}

/** ⌘/Ctrl + B / S / X while the terminal is open (not while typing in a field). */
export function useQuickKeys(t: Tick | null, symbol: string) {
  const ref = React.useRef(t)
  React.useEffect(() => {
    ref.current = t
  }, [t])
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return
      const key = e.key.toLowerCase()
      if (key !== "b" && key !== "s" && key !== "x") return
      e.preventDefault()
      if (e.repeat) return
      if (key === "x") exitAll(ref.current)
      else quickOrder(ref.current, symbol, key === "b" ? "BUY" : "SELL")
    }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [symbol])
}

/** The quick qty box above the chart, with the keys it drives. */
export function QuickQty({ unit }: { unit: string }) {
  const q = useQuickQty()
  const m = isMac() ? "⌘" : "Ctrl"
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-1.5 text-xs">
          <Zap className="text-muted-foreground size-3.5" />
          <span className="text-muted-foreground">Quick qty</span>
          <Input type="number" min={1} max={1000} value={q} aria-label="Quick order quantity" className="num h-7 w-16 px-2 text-xs"
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 1) setQuickQty(v) }} />
          <span className="text-muted-foreground">{unit}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="space-y-1">
        <div><Kbd>{m}</Kbd> + <Kbd>B</Kbd> buy {q} {unit} at market</div>
        <div><Kbd>{m}</Kbd> + <Kbd>S</Kbd> sell {q} {unit} at market</div>
        <div><Kbd>{m}</Kbd> + <Kbd>X</Kbd> exit every open position</div>
        <div><Kbd>{m}</Kbd> + <Kbd>\</Kbd> side panel</div>
      </TooltipContent>
    </Tooltip>
  )
}
