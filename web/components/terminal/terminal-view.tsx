"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"

import { BottomPanel } from "@/components/terminal/bottom-panel"
import { ChartPanel } from "@/components/terminal/chart-panel"
import { InstrumentPanel, SYMBOL } from "@/components/terminal/instrument-panel"
import { OrderWindow, type OrderTicket } from "@/components/terminal/order-window"
import { ReplayControls, ReplayStartCard } from "@/components/terminal/replay-controls"
import { useQuickKeys } from "@/components/terminal/quick-order"
import { JournalTab, PracticeControls, PracticeStartCard } from "@/components/practice/practice-panels"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { PanelLeftClose, PanelLeftOpen } from "lucide-react"
import type { PanelImperativeHandle } from "react-resizable-panels"
import type { Order } from "@/lib/api"
import { price } from "@/lib/format"
import { onEvent, useReplay } from "@/lib/replay-store"

/** The broker screen. `practice`: the practice account (hand trading saved to the database, no rewinds). */
export function TerminalView({ practice = false }: { practice?: boolean }) {
  const t = useReplay()
  const params = useSearchParams()
  const router = useRouter()
  const [ticket, setTicket] = React.useState<OrderTicket | null>(null)
  const tab = params.get("tab") ?? "positions"
  // the engine keeps a replay running between visits: ask first (new day, capital, contract) instead of jumping into it
  const [ready, setReady] = React.useState(false)

  // toast every fill, like a broker terminal
  React.useEffect(
    () =>
      onEvent((e) => {
        if (e.kind === "fill") toast.success(`${e.side} ${e.symbol} × ${e.qty} filled @ ${price(e.price as number)}${e.tag !== "manual" ? ` · ${e.tag}` : ""}`)
        if (e.kind === "order" && e.status === "REJECTED") toast.error(`Rejected: ${e.reason}`)
        if (e.kind === "strategy" && e.status === "entered")
          toast(`E1 ${e.side === "BUY" ? "▲ long" : "▼ short"} past ${price(e.level as number)}`, {
            description: `Target ${e.target != null ? price(e.target as number) : "none"} · stop ${price(e.stop as number)}. Market order sent.`,
          })
      }),
    [],
  )

  // keyboard: B = buy, S = sell, Esc = close the order window
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest("input, textarea, [role=dialog]")) return
      if (e.key === "Escape") setTicket(null)
      if (!t || e.metaKey || e.ctrlKey) return
      if (e.key.toLowerCase() === "b") setTicket({ symbol: SYMBOL, side: "BUY" })
      if (e.key.toLowerCase() === "s") setTicket({ symbol: SYMBOL, side: "SELL" })
    }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [t])

  const trade = (side: "BUY" | "SELL") => setTicket({ symbol: SYMBOL, side })

  // ⌘/Ctrl + B / S / X: quick market buy / sell of the quick qty, exit everything
  useQuickKeys(t, SYMBOL)

  // left card column: a sidebar that closes for more chart room (button, ⌘/Ctrl+\, or drag it shut)
  const side = React.useRef<PanelImperativeHandle | null>(null)
  const [sideOpen, setSideOpen] = React.useState(true)
  const restoring = React.useRef(true)
  const toggleSide = React.useCallback(() => {
    restoring.current = false
    const p = side.current
    if (!p) return
    if (p.isCollapsed()) p.expand()
    else p.collapse()
  }, [])
  // remember whether it was closed (read before the panel reports its first size)
  const [startClosed] = React.useState(() => typeof window !== "undefined" && localStorage.getItem("nselab.sidePanel") === "closed")
  React.useEffect(() => {
    if (startClosed) requestAnimationFrame(() => side.current?.collapse())
    else restoring.current = false
  }, [startClosed])
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault()
        toggleSide()
      }
    }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [toggleSide])
  const sideButton = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" onClick={toggleSide} aria-label={sideOpen ? "Close the side panel" : "Open the side panel"}>
          {sideOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{sideOpen ? "Close the side panel" : "Open the side panel"} · ⌘\</TooltipContent>
    </Tooltip>
  )

  return (
    <div className="h-[calc(100vh-3.5rem)]">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel id="side" panelRef={side} defaultSize="320px" minSize="280px" maxSize="420px" collapsible collapsedSize="0px"
          onResize={(s) => {
            setSideOpen(s.inPixels > 0)
            if (restoring.current) {
              if (s.inPixels > 0) return // first layout, before the stored "closed" is applied
              restoring.current = false
            }
            try {
              localStorage.setItem("nselab.sidePanel", s.inPixels > 0 ? "open" : "closed")
            } catch {}
          }} className={cn("bg-muted/30", sideOpen && "border-r")}>
          <InstrumentPanel onTrade={trade} />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel>
          <div className="flex h-full flex-col">
            {practice ? <PracticeControls leading={sideButton} /> : <ReplayControls leading={sideButton} />}
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
              <ResizablePanel defaultSize="64%" minSize="30%">
                {practice
                  ? (t?.practice || (t && ready)) ? <ChartPanel symbol={SYMBOL} /> : <PracticeStartCard onDone={() => setReady(true)} />
                  : t && ready ? <ChartPanel symbol={SYMBOL} /> : <ReplayStartCard onDone={() => setReady(true)} onResume={t ? () => setReady(true) : undefined} />}
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="36%" minSize="15%">
                <BottomPanel
                  tab={tab}
                  onTab={(v) => router.replace(`${practice ? "/practice" : "/"}?tab=${v}`, { scroll: false })}
                  extra={practice ? { value: "journal", label: "Journal", content: <JournalTab /> } : undefined}
                  onSelect={() => {}}
                  onModify={(o: Order) => setTicket({ symbol: o.symbol, side: o.side, modify: o })}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      <OrderWindow ticket={ticket} onClose={() => setTicket(null)} />
    </div>
  )
}

