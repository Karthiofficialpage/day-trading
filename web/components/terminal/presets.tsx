"use client"

import * as React from "react"
import { Bookmark, Save, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Tip } from "@/components/charts/chart-toolbar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { applyPreset, BUILT_IN, deletePreset, savePreset, useActivePreset, useMyPresets, type Preset } from "@/lib/presets"
import { cn } from "@/lib/utils"

const CUSTOM = "custom"

/** Pick a saved rule combo; shows "Custom" when the settings were changed since. */
export function PresetSelect({ id, className }: { id?: string; className?: string }) {
  const mine = useMyPresets()
  const active = useActivePreset()
  const all = [...BUILT_IN, ...mine]
  return (
    <Select value={active?.id ?? CUSTOM} onValueChange={(v) => {
      const p = all.find((x) => x.id === v)
      if (p) applyPreset(p)
    }}>
      <SelectTrigger id={id} className={cn("w-full", className)}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Built in</SelectLabel>
          {BUILT_IN.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
        </SelectGroup>
        {mine.length > 0 && (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Mine</SelectLabel>
              {mine.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectGroup>
          </>
        )}
        {!active && (
          <>
            <SelectSeparator />
            <SelectItem value={CUSTOM} disabled>Custom (not saved)</SelectItem>
          </>
        )}
      </SelectContent>
    </Select>
  )
}

/** What a preset switches on, in a few words. */
export function presetSummary(p: Pick<Preset, "trade" | "opening">) {
  const t = p.trade
  const parts: string[] = []
  if (t.e1) parts.push(`E1 · stop ${t.stop === "signal_close" ? `close ± ${t.stopOffset} (${t.stopOn})` : t.stop === "signal_candle" ? `candle low/high${t.stopMax ? ` (max ${t.stopMax})` : ""}` : t.stop === "points" ? `${t.stopPts} pts, wait ${t.waitCandles}` : t.stop === "level_band" ? "band" : "opposite level"}`)
  if (t.va) {
    const v = [t.vaReject && "V1 V2", t.vaAccept && "V3", t.vaFailed && "V4"].filter(Boolean).join(" ")
    parts.push(`Value area ${v || "(no rules)"} · ${t.vaTarget === "poc" ? "POC target" : "level target"}`)
  }
  if (!parts.length) parts.push("No entries")
  parts.push(`${t.size === "max" ? "max size" : `${t.lots} lot/unit`} · ${t.dayLimit ? `${t.maxTrades}/day` : "no day limit"}`)
  return parts.join(" · ")
}

/** Toolbar button: pick, save and delete rule presets. */
export function PresetsButton({ disabled }: { disabled?: boolean }) {
  const mine = useMyPresets()
  const active = useActivePreset()
  const [name, setName] = React.useState("")
  const save = () => {
    const n = name.trim()
    if (!n) return
    const p = savePreset(n)
    setName("")
    toast.success(`Preset saved: ${p.name}`)
  }
  return (
    <Popover>
      <Tip side="left" label={`Preset · ${active?.name ?? "Custom"}`} hint="Saved rule combos: pick one to switch every rule and toggle at once, or save what you have now.">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-lg" aria-label="Presets" disabled={disabled} className="relative">
            <Bookmark className={active && !active.builtIn ? "fill-current" : undefined} />
            {!active && <span className="bg-level absolute top-1.5 right-1.5 size-1.5 rounded-full" />}
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="left" align="start" className="w-80 p-0">
        <div className="flex flex-col gap-3 p-4">
          <Field>
            <FieldLabel htmlFor="preset-pick">Preset</FieldLabel>
            <PresetSelect id="preset-pick" />
            <FieldDescription>{active ? active.about ?? presetSummary(active) : "Changed since the last preset. Save it to keep this combo."}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="preset-name">Save current rules as</FieldLabel>
            <div className="flex gap-2">
              <Input id="preset-name" placeholder="e.g. V2 only, 15-pt stop" value={name} onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && save()} />
              <Button onClick={save} disabled={!name.trim()}><Save /> Save</Button>
            </div>
            <FieldDescription>Same name replaces it. Saved in this browser.</FieldDescription>
          </Field>
        </div>
        {mine.length > 0 && (
          <>
            <Separator />
            <ScrollArea className="max-h-64">
              <ItemGroup className="p-2">
                {mine.map((p) => (
                  <Item key={p.id} size="sm" className="cursor-pointer" onClick={() => applyPreset(p)}>
                    <ItemContent className="min-w-0">
                      <ItemTitle>
                        {p.name}
                        {active?.id === p.id && <Badge variant="secondary">In use</Badge>}
                      </ItemTitle>
                      <ItemDescription className="line-clamp-2">{presetSummary(p)}</ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${p.name}`} onClick={(e) => {
                        e.stopPropagation()
                        deletePreset(p.id)
                        toast.info(`Preset deleted: ${p.name}`)
                      }}><Trash2 /></Button>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            </ScrollArea>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
