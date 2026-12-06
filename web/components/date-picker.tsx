"use client"

import * as React from "react"
import { CalendarIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fmtDate, isoDate, parseDate } from "@/lib/format"
import { cn } from "@/lib/utils"

/** shadcn Calendar in a Popover. `enabled` (ISO dates) limits pickable days, e.g. days with data. */
export function DatePicker({
  value,
  onChange,
  enabled,
  placeholder = "Pick a date",
  className,
  size,
  align = "start",
  side,
}: {
  value?: string
  onChange: (v: string) => void
  enabled?: string[]
  placeholder?: string
  className?: string
  size?: "sm" | "default"
  align?: "start" | "center" | "end"
  side?: "top" | "bottom"
}) {
  const [open, setOpen] = React.useState(false)
  const set = React.useMemo(() => (enabled ? new Set(enabled) : null), [enabled])
  const sel = value ? parseDate(value) : undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size={size} className={cn("num justify-start gap-2 font-normal", !value && "text-muted-foreground", className)}>
          <CalendarIcon className="size-4" />
          {value ? fmtDate(value, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align={align} side={side}>
        <Calendar
          mode="single"
          selected={sel}
          defaultMonth={sel ?? (enabled?.length ? parseDate(enabled[enabled.length - 1]) : undefined)}
          captionLayout="dropdown"
          startMonth={new Date(2022, 0)}
          endMonth={new Date(new Date().getFullYear(), 11)}
          disabled={set ? (d: Date) => !set.has(isoDate(d)) : undefined}
          onSelect={(d) => {
            if (d) {
              onChange(isoDate(d))
              setOpen(false)
            }
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Date range as two pickers. */
export function DateRange({ start, end, onChange, enabled }: { start: string; end: string; onChange: (s: string, e: string) => void; enabled?: string[] }) {
  return (
    <div className="flex items-center gap-2">
      <DatePicker value={start} onChange={(s) => onChange(s, end)} enabled={enabled} className="flex-1" />
      <span className="text-muted-foreground text-xs">to</span>
      <DatePicker value={end} onChange={(e) => onChange(start, e)} enabled={enabled} className="flex-1" />
    </div>
  )
}
