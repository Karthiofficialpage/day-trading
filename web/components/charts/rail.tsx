"use client"

import * as React from "react"
import { ChevronsLeft, ChevronsRight } from "lucide-react"

import { cn } from "@/lib/utils"

/** True inside a rail that is wide enough to show names next to the icons. */
export const RailWide = React.createContext(false)

const NARROW = 44
const WIDE = 200
const MAX = 280
const SHOW_LABELS = 110 // names appear from this width

function stored(key: string) {
  if (typeof window === "undefined") return NARROW
  const v = Number(localStorage.getItem(key))
  return Number.isFinite(v) && v >= NARROW ? Math.min(v, MAX) : NARROW
}

/**
 * A tool strip on the side of the chart. Drag its inner edge to widen it (names show next to the icons),
 * double-click the edge or use the arrow at the bottom to switch between icons only and icons with names.
 */
export function Rail({ side, storageKey, children }: { side: "left" | "right"; storageKey: string; children: React.ReactNode }) {
  const key = `nselab.rail.${storageKey}`
  const [width, setWidth] = React.useState(NARROW)
  React.useEffect(() => setWidth(stored(key)), [key])
  const save = React.useCallback((w: number) => {
    setWidth(w)
    try {
      localStorage.setItem(key, String(w))
    } catch {}
  }, [key])
  const wide = width >= SHOW_LABELS
  const toggle = () => save(wide ? NARROW : WIDE)

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = width
    const dir = side === "left" ? 1 : -1
    let last = w0
    const move = (ev: PointerEvent) => {
      last = Math.max(NARROW, Math.min(MAX, w0 + (ev.clientX - x0) * dir))
      setWidth(last)
    }
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      save(last < SHOW_LABELS - 20 ? NARROW : Math.max(last, SHOW_LABELS)) // snap: icons only, or wide enough for names
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const Chevron = (side === "left") === wide ? ChevronsLeft : ChevronsRight
  return (
    <RailWide.Provider value={wide}>
      <div className={cn("bg-background relative flex shrink-0 flex-col", side === "left" ? "border-r" : "border-l")} style={{ width }}>
        <div className={cn("flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto py-2", wide ? "items-stretch px-1.5" : "items-center")}>
          {children}
        </div>
        <button
          onClick={toggle}
          aria-label={wide ? "Show icons only" : "Show names"}
          title={wide ? "Show icons only" : "Show names"}
          className="text-muted-foreground hover:text-foreground hover:bg-muted flex h-7 shrink-0 items-center justify-center border-t"
        >
          <Chevron className="size-4" />
        </button>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize toolbar"
          title="Drag to resize · double-click to switch"
          onPointerDown={onDown}
          onDoubleClick={toggle}
          className={cn(
            "hover:bg-ring/50 active:bg-ring absolute inset-y-0 z-10 w-1.5 cursor-col-resize transition-colors",
            side === "left" ? "-right-[3px]" : "-left-[3px]",
          )}
        />
      </div>
    </RailWide.Provider>
  )
}

/** Name shown next to a rail item when the rail is wide; clicking it clicks the item's button. */
export function RailRow({ label, children }: { label: string; children: React.ReactNode }) {
  const wide = React.useContext(RailWide)
  const row = React.useRef<HTMLDivElement>(null)
  if (!wide) return <>{children}</>
  return (
    <div ref={row} className="hover:bg-muted/60 flex min-w-0 items-center gap-1 rounded-md">
      {children}
      <span
        className="text-foreground/80 min-w-0 flex-1 cursor-pointer truncate pr-2 text-xs select-none"
        onClick={() => row.current?.querySelector<HTMLElement>("button:not([disabled]), a[href]")?.click()}
      >
        {label}
      </span>
    </div>
  )
}
