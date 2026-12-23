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

// 50/15 breakout (user, 7 Dec 2026): strong body escapes a level's band after the swing crossed it, FVG / order block, ladder exit
const BREAKOUT: Partial<ToolboxSettings["trade"]> = {
  timeframe: 15, cross: "line", bodyMin: 0.55, swingCross: 30, fvg: true, obFilter: true, confluence: "all", windows: "13:00-15:00",
  stop: "signal_candle", stopOn: "touch", stopMax: 0, targetGap: 5, trail: "ladder", nextClose: false, nearTarget: true, noRoom: true,
  parallel: false, onOpposite: "ignore", dayLimit: false, entryMin: 0, entryMax: 0, skipped: true,
}

export const BUILT_IN: Preset[] = [
  make("builtin:brk-best", "50/15 breakout · 15m FVG + OB, 13:00–15:00", "Study of 7 Dec 2026, best window: 15-minute candle with a 55%+ body closes past a level's ±15 line after the swing crossed the level in the 30 min before; needs a fair value gap and an order block; stop at the candle's low / high; ladder exit from 5 pts before the next level. 2015–2026: 234 trades, 66% won. Skipped signals are shown with the reason.", BREAKOUT),
  make("builtin:brk-fixed", "50/15 breakout · 15m FVG + OB, fixed target", "Same entries, but out at a LIMIT 5 pts before the next level instead of the ladder. Wins more often (about 70%) but earns fewer points.", { ...BREAKOUT, trail: "off" }),
  make("builtin:bos-yours", "BOS entry · your 2 Dec trades (5m)", "Copied from your 2 Dec manual trades: a BOS with the trend in the 20 min before, then a 5-minute candle that closes past a level's ±15 line the same way. Out at a LIMIT 5 pts before the next level (near miss), stop past the crossed level's band. It takes both your 2 Dec shorts (09:55, 10:45). Skipped signals show why.",
    { timeframe: 5, cross: "line", bosFilter: true, bosKind: "bos", bosWindow: 20, bosTimeframe: 1, stop: "level_band", stopOn: "touch", stopMax: 0, targetGap: 5, trail: "off",
      nextClose: false, nearTarget: true, noRoom: true, parallel: false, onOpposite: "ignore", dayLimit: false, entryMin: 0, entryMax: 0, skipped: true }),
  make("builtin:brk-yours", "50/15 breakout · your rules (5m, two sessions)", "Your rules as written: 5-minute candles, an FVG or an order block is enough, entries 09:30–11:30 and 12:30–14:30, ladder exit. Lost money in 2026: use it to spot the bad entries.", { ...BREAKOUT, timeframe: 5, confluence: "any", windows: "09:30-11:30,12:30-14:30" }),
  make("builtin:best2026", "Best 2026 · E1 tuned", "Adopted 5 Dec 2026: max 2 trades a day, close ≤ 20 pts past the level, stop at the opposite level, take profit at the level. 2026 on ATM options: 50% win, +721 pts.", {}),
  make("builtin:5m-steady", "5-min · Steadiest (15m, 1 a day, by 12:00)", "Found 6 Dec 2026 on the TradingView 5-minute days (18 May – 4 Dec): 15-minute candles, at most 1 trade a day, no entries after 12:00. Each change helped both halves. 139 days on 1 ATM options lot: 60 trades, 51.7% win, about break-even (+₹228).", { timeframe: 15, dayLimit: true, maxTrades: 1, entryUntil: "12:00" }),
  make("builtin:5m-tuned", "5-min · Tuned May–Sep (overfit)", "Best on 18 May – 30 Sep only (+₹7,746, 69% win) but it lost ₹6,006 on the held-out 1 Oct – 4 Dec days: 10-minute candles, wick cross, no next-candle exit, with the day's trend, shorts only, entries until 14:00, target on a close. Kept to see why it failed, not to follow.", { timeframe: 10, cross: "wick", nextClose: false, trend: true, direction: "short", entryUntil: "14:00", targetFill: "close" }),
  make("builtin:before", "Before tuning · E1", "The rules before the 5 Dec 2026 search: candle stop, take profit 2 pts early, no day limit, no entry cap.", { stop: "signal_candle", targetGap: 2, dayLimit: false, maxTrades: 3, entryMax: 0 }),
  make("builtin:ftv1", "Finance Trends v1", "Their rules as written: line cross, stop on a close back across the level, one trade at a time.", { cross: "line", stop: "level", stopOn: "close", nextClose: false, nearTarget: false, parallel: false, exitWait: true, dayLimit: false, entryMax: 0, targetGap: 2 }),
  make("builtin:ftv3", "Finance Trends v3", "v2's 15-20 window plus resistance/support zones (R1-R5).", { cross: "line", stop: "level", stopOn: "close", nextClose: false, nearTarget: false, parallel: false, exitWait: true, dayLimit: false, entryMax: 20, targetGap: 2, srZones: true }),
  make("builtin:scalp", "Scalp only", "Late opening-range breakout, 15-pt target and stop.", { e1: false, scalp: true }),
  make("builtin:lb", "Level break only", "Touch, break, corridor candle decides.", { e1: false, lb: true }),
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
