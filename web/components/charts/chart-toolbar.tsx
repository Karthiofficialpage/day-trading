"use client"

import * as React from "react"
import {
  Camera, Eraser, Expand, Eye, EyeOff, Layers, Lock, LockOpen, Magnet, Minus, MousePointer2, MoveRight, MoveUpRight,
  Palette, Rows3, Ruler, Scissors, SeparatorVertical, Slash, Square, Target, Trash2, TrendingDown, TrendingUp, Type, type LucideIcon,
} from "lucide-react"

import { COLORS, type ToolType } from "@/components/charts/drawings"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export type Levels = { running: boolean; prevDay: boolean; open: boolean }
export type Studies = { volume: boolean; delta: boolean; tpo: boolean; fvg: boolean; fvgHideFilled: boolean; fvgAllDays: boolean }

const TOOLS: { id: ToolType; label: string; hint: string; icon: LucideIcon }[][] = [
  [{ id: "cursor", label: "Cursor", hint: "Select, move and edit drawings", icon: MousePointer2 }],
  [
    { id: "trend", label: "Trend line", hint: "Click two points (or drag)", icon: Slash },
    { id: "ray", label: "Ray", hint: "Line through two points, extended", icon: MoveUpRight },
    { id: "hline", label: "Horizontal line", hint: "One click: a price level", icon: Minus },
    { id: "hray", label: "Horizontal ray", hint: "Level from a point to the right", icon: MoveRight },
    { id: "vline", label: "Vertical line", hint: "One click: a moment in time", icon: SeparatorVertical },
  ],
  [
    { id: "rect", label: "Rectangle", hint: "Zone between two corners", icon: Square },
    { id: "fib", label: "Fib retracement", hint: "Swing start, then swing end", icon: Rows3 },
    { id: "measure", label: "Measure", hint: "Points, %, bars and time between two points", icon: Ruler },
  ],
  [
    { id: "tsl", label: "Target & stop", hint: "Click entry, then stop (below = long, above = short). Drag the target. Green/red zones are tracked live", icon: Target },
    { id: "long", label: "Long position", hint: "Click entry, then stop: target starts at 2R", icon: TrendingUp },
    { id: "short", label: "Short position", hint: "Click entry, then stop: target starts at 2R", icon: TrendingDown },
    { id: "text", label: "Text note", hint: "Click to place a note", icon: Type },
  ],
]

function Tip({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">
        <div className="font-medium">{label}</div>
        {hint && <div className="opacity-70">{hint}</div>}
      </TooltipContent>
    </Tooltip>
  )
}

export function ChartToolbar(p: {
  tool: ToolType; onTool: (t: ToolType) => void
  magnet: boolean; onMagnet: (v: boolean) => void
  locked: boolean; onLocked: (v: boolean) => void
  hidden: boolean; onHidden: (v: boolean) => void
  color: string; onColor: (c: string) => void
  levels: Levels; onLevels: (l: Levels) => void
  studies: Studies; onStudies: (s: Studies) => void; hasVolume: boolean
  cut: boolean; onCut?: (v: boolean) => void
  hasSelection: boolean; count: number
  onDelete: () => void; onClear: () => void; onFit: () => void; onScreenshot: () => void
}) {
  return (
    <div className="bg-background flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r py-2">
      {p.onCut && (
        <>
          <Tip label="Bar replay" hint="Click a bar to replay the market from that moment">
            <Toggle size="lg" className="px-0" pressed={p.cut} onPressedChange={p.onCut} aria-label="Bar replay"><Scissors /></Toggle>
          </Tip>
          <Separator className="my-1 w-6" />
        </>
      )}
      {TOOLS.map((group, gi) => (
        <React.Fragment key={gi}>
          {gi > 0 && <Separator className="my-1 w-6" />}
          {group.map((t) => (
            <Tip key={t.id} label={t.label} hint={t.hint}>
              <Toggle size="lg" className="px-0" pressed={p.tool === t.id} onPressedChange={() => p.onTool(t.id)} aria-label={t.label}>
                <t.icon />
              </Toggle>
            </Tip>
          ))}
        </React.Fragment>
      ))}
      <Separator className="my-1 w-6" />
      <Tip label="Magnet" hint="Snap points to candle open/high/low/close">
        <Toggle size="lg" className="px-0" pressed={p.magnet} onPressedChange={p.onMagnet} aria-label="Magnet"><Magnet /></Toggle>
      </Tip>
      <DropdownMenu>
        <Tip label="Colour" hint="For new drawings, or the selected one">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-lg" aria-label="Colour">
              <Palette style={{ color: `var(${p.color})` }} />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent side="right" align="start" className="flex w-auto gap-1 p-2">
          {COLORS.map((c) => (
            <button
              key={c}
              aria-label={c}
              onClick={() => p.onColor(c)}
              className={cn("size-6 rounded-full border-2", p.color === c ? "border-ring" : "border-transparent")}
              style={{ background: `var(${c})` }}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <Tip label="Studies & levels" hint="Volume, Delta, TPO, FVG, running day high/low, previous day">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-lg" aria-label="Day levels"><Layers /></Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent side="right" align="start" className="w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Studies</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={p.studies.volume} onCheckedChange={(v) => p.onStudies({ ...p.studies, volume: !!v })} onSelect={(e) => e.preventDefault()}>
              Volume{!p.hasVolume && <span className="text-muted-foreground ml-auto pl-3">none in data</span>}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={p.studies.delta} onCheckedChange={(v) => p.onStudies({ ...p.studies, delta: !!v })} onSelect={(e) => e.preventDefault()}>
              Delta{!p.hasVolume && <span className="text-muted-foreground ml-auto pl-3">price delta</span>}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={p.studies.tpo} onCheckedChange={(v) => p.onStudies({ ...p.studies, tpo: !!v })} onSelect={(e) => e.preventDefault()}>
              TPO profile (POC, value area)
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={p.studies.fvg} onCheckedChange={(v) => p.onStudies({ ...p.studies, fvg: !!v })} onSelect={(e) => e.preventDefault()}>
              Fair value gaps (FVG)
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem disabled={!p.studies.fvg} checked={p.studies.fvgHideFilled} onCheckedChange={(v) => p.onStudies({ ...p.studies, fvgHideFilled: !!v })} onSelect={(e) => e.preventDefault()}>
              <span className="pl-3">Hide filled gaps</span>
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuRadioGroup
              value={p.studies.fvgAllDays ? "all" : "today"}
              onValueChange={(v) => p.onStudies({ ...p.studies, fvgAllDays: v === "all" })}
            >
              <DropdownMenuRadioItem value="today" disabled={!p.studies.fvg} onSelect={(e) => e.preventDefault()}>
                <span className="pl-3">FVG: current day only</span>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="all" disabled={!p.studies.fvg} onSelect={(e) => e.preventDefault()}>
                <span className="pl-3">FVG: running across days</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Day levels</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={p.levels.running} onCheckedChange={(v) => p.onLevels({ ...p.levels, running: !!v })} onSelect={(e) => e.preventDefault()}>
              Running day high / low
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={p.levels.prevDay} onCheckedChange={(v) => p.onLevels({ ...p.levels, prevDay: !!v })} onSelect={(e) => e.preventDefault()}>
              Previous day high / low / close
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={p.levels.open} onCheckedChange={(v) => p.onLevels({ ...p.levels, open: !!v })} onSelect={(e) => e.preventDefault()}>
              Today&apos;s open
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Separator className="my-1 w-6" />
      <Tip label={p.locked ? "Unlock drawings" : "Lock drawings"}>
        <Toggle size="lg" className="px-0" pressed={p.locked} onPressedChange={p.onLocked} aria-label="Lock">{p.locked ? <Lock /> : <LockOpen />}</Toggle>
      </Tip>
      <Tip label={p.hidden ? "Show drawings" : "Hide drawings"}>
        <Toggle size="lg" className="px-0" pressed={p.hidden} onPressedChange={p.onHidden} aria-label="Hide">{p.hidden ? <EyeOff /> : <Eye />}</Toggle>
      </Tip>
      <Tip label="Delete selected" hint="Or press Delete">
        <Button variant="ghost" size="icon-lg" disabled={!p.hasSelection} onClick={p.onDelete} aria-label="Delete selected"><Trash2 /></Button>
      </Tip>
      <Tip label="Remove all drawings" hint={`${p.count} on this chart`}>
        <Button variant="ghost" size="icon-lg" disabled={!p.count} onClick={p.onClear} aria-label="Remove all"><Eraser /></Button>
      </Tip>
      <Separator className="my-1 w-6" />
      <Tip label="Fit all bars">
        <Button variant="ghost" size="icon-lg" onClick={p.onFit} aria-label="Fit"><Expand /></Button>
      </Tip>
      <Tip label="Save as image" hint="PNG with your drawings">
        <Button variant="ghost" size="icon-lg" onClick={p.onScreenshot} aria-label="Screenshot"><Camera /></Button>
      </Tip>
    </div>
  )
}
