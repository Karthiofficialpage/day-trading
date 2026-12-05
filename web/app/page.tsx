"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"

import { BottomPanel } from "@/components/terminal/bottom-panel"
import { ChartPanel } from "@/components/terminal/chart-panel"
import { InstrumentPanel, SYMBOL } from "@/components/terminal/instrument-panel"
import { OrderWindow, type OrderTicket } from "@/components/terminal/order-window"
import { ReplayControls, ReplayStartCard } from "@/components/terminal/replay-controls"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import type { Order } from "@/lib/api"
import { price } from "@/lib/format"
import { onEvent, useReplay } from "@/lib/replay-store"

function Terminal() {
  const t = useReplay()
  const params = useSearchParams()
  const router = useRouter()
  const [ticket, setTicket] = React.useState<OrderTicket | null>(null)
  const tab = params.get("tab") ?? "positions"

  // toast every fill, like a broker terminal
  React.useEffect(
    () =>
      onEvent((e) => {
        if (e.kind === "fill") toast.success(`${e.side} ${e.symbol} × ${e.qty} filled @ ${price(e.price as number)}${e.tag !== "manual" ? ` · ${e.tag}` : ""}`)
        if (e.kind === "order" && e.status === "REJECTED") toast.error(`Rejected: ${e.reason}`)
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

  return (
    <div className="h-[calc(100vh-3.5rem)]">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize="320px" minSize="280px" maxSize="420px" className="bg-muted/30 border-r">
          <InstrumentPanel onTrade={trade} />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel>
          <div className="flex h-full flex-col">
            <ReplayControls />
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
              <ResizablePanel defaultSize="64%" minSize="30%">
                {t ? <ChartPanel symbol={SYMBOL} /> : <ReplayStartCard />}
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="36%" minSize="15%">
                <BottomPanel
                  tab={tab}
                  onTab={(v) => router.replace(`/?tab=${v}`, { scroll: false })}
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

export default function Page() {
  return (
    <React.Suspense>
      <Terminal />
    </React.Suspense>
  )
}
