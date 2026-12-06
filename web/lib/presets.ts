"use client"
// Saved rule combos: the Setup, Levels and Trade settings (opening + trade groups) under a name.
// Built-in presets come first; your own are kept in localStorage.
import { useSyncExternalStore } from "react"

import { DEFAULTS, getToolbox, setToolbox, useToolbox, type ToolboxSettings } from "@/lib/toolbox"

export type Preset = {
  id: string
  name: string
  about?: string
  builtIn?: boolean
  opening: ToolboxSettings["opening"]
  trade: ToolboxSettings["trade"]
  savedAt?: string
}

const make = (id: string, name: string, about: string, trade: Partial<ToolboxSettings["trade"]>): Preset => ({
  id, name, about, builtIn: true, opening: DEFAULTS.opening, trade: { ...DEFAULTS.trade, ...trade },
})

export const BUILT_IN: Preset[] = [
  make("builtin:e1", "E1 only", "15-point close past a level; next level target, opposite level stop.", { e1: true, va: false }),
  make("builtin:va", "Value area · V1 V2 V4", "Rejection wicks and failed breakouts at the value area. No E1, no V3.", { e1: false, va: true, vaAccept: false }),
  make("builtin:e1va", "E1 + value area", "Both entry sets on one position. V3 off.", { e1: true, va: true, vaAccept: false }),
]

const KEY = "nselab.presets"
let mine: Preset[] = []
let loaded = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function load() {
  if (loaded || typeof window === "undefined") return
  loaded = true
  try {
    mine = JSON.parse(localStorage.getItem(KEY) || "[]")
  } catch {}
}
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(mine))
  } catch {}
  emit()
}
function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
const NONE: Preset[] = []
export function useMyPresets() {
  load()
  return useSyncExternalStore(subscribe, () => mine, () => NONE)
}

/** Save the current rule settings under a name (same name: overwritten). */
export function savePreset(name: string): Preset {
  load()
  const s = getToolbox()
  const old = mine.find((p) => p.name.toLowerCase() === name.toLowerCase())
  const p: Preset = { id: old?.id ?? `mine:${Date.now()}`, name, opening: s.opening, trade: s.trade, savedAt: new Date().toISOString() }
  mine = old ? mine.map((x) => (x.id === old.id ? p : x)) : [...mine, p]
  persist()
  return p
}

export function deletePreset(id: string) {
  load()
  mine = mine.filter((p) => p.id !== id)
  persist()
}

export function applyPreset(p: Preset) {
  // newer settings missing from an older preset fall back to the defaults
  setToolbox("opening", { ...DEFAULTS.opening, ...p.opening })
  setToolbox("trade", { ...DEFAULTS.trade, ...p.trade })
}

const same = <T extends object>(a: T, b: T) => (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k])

/** The preset the current settings match, or null when they've been changed ("Custom"). */
export function useActivePreset(): Preset | null {
  const box = useToolbox()
  const list = [...useMyPresets(), ...BUILT_IN]
  return list.find((p) => same(box.opening, { ...DEFAULTS.opening, ...p.opening }) && same(box.trade, { ...DEFAULTS.trade, ...p.trade })) ?? null
}

export function allPresets(my: Preset[]) {
  return [...BUILT_IN, ...my]
}
