"use client"

import * as React from "react"
import { GripHorizontal, Info } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, ApiError, type Order } from "@/lib/api"
import { inr, price } from "@/lib/format"
import { useReplay } from "@/lib/replay-store"
import { useInstruments } from "@/lib/use-instruments"
import { cn } from "@/lib/utils"

export type OrderTicket = { symbol: string; side: "BUY" | "SELL"; modify?: Order }

type Estimate = { margin: number; value: number; charges_round_trip: { total: number }; breakeven_points: number }

export function OrderWindow({ ticket, onClose }: { ticket: OrderTicket | null; onClose: () => void }) {
  const tick = useReplay()
  const { bySymbol } = useInstruments()
  const [side, setSide] = React.useState<"BUY" | "SELL">("BUY")
  const [product, setProduct] = React.useState("MIS")
  const [type, setType] = React.useState("MARKET")
  const [qty, setQty] = React.useState("1")
  const [px, setPx] = React.useState("")
  const [trig, setTrig] = React.useState("")
  const [est, setEst] = React.useState<Estimate | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [drag, setDrag] = React.useState({ x: 0, y: 0 })
  const dragStart = React.useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const sym = ticket?.symbol ?? ""
  const ins = bySymbol[sym]
  const isIndex = ins?.kind === "index"
  const lot = ins?.lot_size ?? 1
  const ltp = tick?.quotes?.[sym]?.ltp
  const modify = ticket?.modify

  React.useEffect(() => {
    if (!ticket) return
    setSide(ticket.side)
    if (modify) {
      setType(modify.order_type)
      setProduct(modify.product)
      setQty(String(isIndex ? modify.qty / lot : modify.qty))
      setPx(modify.price ? String(modify.price) : "")
      setTrig(modify.trigger ? String(modify.trigger) : "")
    } else {
      setType("MARKET")
      setQty("1")
      setPx(ltp ? ltp.toFixed(2) : "")
      setTrig("")
    }
    setDrag({ x: 0, y: 0 })
  }, [ticket]) // eslint-disable-line react-hooks/exhaustive-deps

  const units = (parseInt(qty) || 0) * (isIndex ? lot : 1)
  const refPrice = type === "LIMIT" || type === "SL" ? parseFloat(px) : type === "SL-M" ? parseFloat(trig) : ltp

  React.useEffect(() => {
    if (!ticket || !units || !refPrice) return setEst(null)
    const t = setTimeout(() => {
      api<Estimate>("/estimate", { method: "POST", json: { symbol: sym, side, qty: units, price: refPrice, product } })
        .then(setEst)
        .catch(() => setEst(null))
    }, 200)
    return () => clearTimeout(t)
  }, [ticket, sym, side, units, refPrice, product])

  const submit = async () => {
    if (!tick) {
      toast.error("Start a replay day first, then place orders.")
      return
    }
    setBusy(true)
    try {
      const body = {
        qty: units, order_type: type,
        price: type === "LIMIT" || type === "SL" ? parseFloat(px) : null,
        trigger: type === "SL" || type === "SL-M" ? parseFloat(trig) : null,
      }
      const o = modify
        ? await api<Order>(`/replay/orders/${modify.id}`, { method: "PUT", json: body })
        : await api<Order>("/replay/orders", { method: "POST", json: { symbol: sym, side, product, ...body } })
      if (o.status === "REJECTED") toast.error(`Order rejected: ${o.reason}`)
      else {
        toast.success(`${modify ? "Modified" : side} ${sym} × ${units} · ${o.order_type} · ${o.status}`)
        onClose()
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Order failed")
    } finally {
      setBusy(false)
    }
  }

  const onDragDown = (e: React.PointerEvent) => {
    dragStart.current = { x: e.clientX, y: e.clientY, ox: drag.x, oy: drag.y }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onDragMove = (e: React.PointerEvent) => {
    const s = dragStart.current
    if (s) setDrag({ x: s.ox + e.clientX - s.x, y: s.oy + e.clientY - s.y })
  }

  const buy = side === "BUY"
  return (
    <Dialog open={!!ticket} onOpenChange={(o) => !o && onClose()} modal={false}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !busy) submit()
        }}
        style={{ translate: `${drag.x}px ${drag.y}px` }}
        className="gap-0 overflow-hidden p-0 shadow-2xl sm:max-w-[460px]"
      >
        <div
          onPointerDown={onDragDown}
          onPointerMove={onDragMove}
          onPointerUp={() => (dragStart.current = null)}
          className={cn("cursor-move px-5 py-3 select-none", buy ? "bg-buy text-buy-foreground" : "bg-sell text-sell-foreground")}
        >
          <div className="flex items-center justify-between">
            <DialogTitle className="text-base font-semibold">
              {modify ? "Modify · " : ""}{buy ? "Buy" : "Sell"} {ins?.display ?? sym}{" "}
              <span className="text-xs font-normal opacity-80">× {units.toLocaleString("en-IN")} qty</span>
            </DialogTitle>
            <div className="flex items-center gap-2 text-xs">
              <GripHorizontal className="size-4 opacity-60" />
              {!modify && (
                <Switch checked={!buy} onCheckedChange={(v) => setSide(v ? "SELL" : "BUY")} aria-label="Switch buy/sell" className="data-[state=unchecked]:bg-white/40 data-[state=checked]:bg-white/40" />
              )}
            </div>
          </div>
          <DialogDescription className="num text-xs opacity-90" asChild>
            <div>
              NSE · LTP {price(ltp)} {isIndex && <>· index price used as futures proxy · lot {lot}</>}
            </div>
          </DialogDescription>
        </div>

        <div className="space-y-4 px-5 py-4">
          <RadioGroup value={product} onValueChange={setProduct} className="flex gap-6" disabled={!!modify}>
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value="MIS" /> Intraday <span className="text-muted-foreground">MIS</span>
            </Label>
            <Label className="flex items-center gap-2 font-normal">
              <RadioGroupItem value={isIndex ? "NRML" : "CNC"} /> {isIndex ? "Overnight" : "Longterm"}{" "}
              <span className="text-muted-foreground">{isIndex ? "NRML" : "CNC"}</span>
            </Label>
          </RadioGroup>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs">{isIndex ? `Lots (×${lot})` : "Qty"}</Label>
              <Input className="num" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs">Price</Label>
              <Input className="num" type="number" step="0.05" value={type === "MARKET" || type === "SL-M" ? "" : px}
                placeholder={type === "MARKET" || type === "SL-M" ? "Market" : ""}
                disabled={type === "MARKET" || type === "SL-M"} onChange={(e) => setPx(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs">Trigger price</Label>
              <Input className="num" type="number" step="0.05" value={trig} disabled={type === "MARKET" || type === "LIMIT"}
                onChange={(e) => setTrig(e.target.value)} />
            </div>
          </div>

          <ToggleGroup type="single" variant="outline" value={type} onValueChange={(v) => v && setType(v)} className="w-full">
            {["MARKET", "LIMIT", "SL", "SL-M"].map((t) => (
              <ToggleGroupItem key={t} value={t} className="flex-1 text-xs">{t === "MARKET" ? "Market" : t === "LIMIT" ? "Limit" : t}</ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <Separator />
        <div className="bg-muted/40 flex items-center justify-between gap-3 px-5 py-3">
          <div className="num space-y-0.5 text-xs">
            <div>
              <span className="text-muted-foreground">Margin </span>
              <span className="font-medium">{inr(est?.margin)}</span>
              <span className="text-muted-foreground"> · Avail. </span>
              <span className="font-medium">{inr(tick?.funds.available_margin)}</span>
            </div>
            <div className="text-muted-foreground flex items-center gap-1">
              Charges (round trip) {inr(est?.charges_round_trip.total)}
              <Tooltip>
                <TooltipTrigger asChild><Info className="size-3" /></TooltipTrigger>
                <TooltipContent>
                  Brokerage, STT, exchange, SEBI, stamp and GST for a buy + sell of this size. Break-even move: {price(est?.breakeven_points)} pts
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
          <div className="flex gap-2">
            <Button disabled={busy || !units} onClick={submit}
              className={cn("min-w-20", buy ? "bg-buy text-buy-foreground hover:bg-buy/90" : "bg-sell text-sell-foreground hover:bg-sell/90")}>
              {modify ? "Modify" : buy ? "Buy" : "Sell"}
            </Button>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
