"use client"
// Strategy toolbox: which of our own strategy rules (and chart helpers) are switched on.
// Saved in localStorage and shared by the chart and the toolbox panel.
import { useSyncExternalStore } from "react"

export type OpeningSetup = {
  date: string
  first: Candle
  second: Candle
  combo: string
  doji: boolean
  start: number | null
  source: "low" | "high" | "open" | null   // "open": the day's open (the TradingView extension's option)
}
type Candle = { open: number; high: number; low: number; close: number; colour: "green" | "red" | "doji" }

export type ToolboxSettings = {
  opening: {
    enabled: boolean
    combo: boolean // label the two opening candles
    startLine: boolean
    doji: boolean // mark doji days as "no trades"
    levels: boolean
    step: number
    band: boolean
    bandPts: number
    moves: boolean // mark closes that break past a level's band
    allDays: boolean // draw every loaded day, not just the latest
    labels: boolean // level labels (+50, −100 ...) at the left
    bandLabels: boolean // ±15 labels on the band edges
  }
  /** Entry / exit rules (sent to the engine as its Rules). */
  trade: {
    e1: boolean // E1 signals on the chart
    zones: boolean // target / stop zones for each trade
    skipped: boolean // signals the rule stack skipped, with the reason
    outcomes: boolean // right / wrong mark on each prediction
    cross: "open_or_move" | "move" | "open" | "prev_close" | "wick" | "line"
    parallel: boolean // another trade may open while one is running
    maxOpen: number // parallel trades at once (0 = no limit)
    timeframe: number
    direction: "both" | "long" | "short"
    target: "next_level" | "none"
    stop: "signal_close" | "signal_candle" | "opposite_level" | "level_band" | "points" | "level"
    stopOn: "touch" | "close" // out when price touches the stop (SL-M) or when a candle closes past it
    stopMax: number // trigger-candle stop: at most this many points from the entry (0 = no cap)
    stopOffset: number // signal-close stop: this many points past the close
    targetGap: number // take profit this many points before the target level
    nearTarget: boolean // E1: skip when the close is already inside the target level's band
    reasons: boolean // why each entry was taken, drawn on its trigger candle
    stopPts: number // points from the entry price
    waitCandles: number // candles to wait before the points stop counts
    check: "past_stop" | "not_in_profit" // at the last waiting candle's close, exit if...
    hardStop: "opposite_level" | "none" // safety stop while waiting
    targetFill: "touch" | "close" | "band" // target hit by a wick, only by a close, or a close inside its band
    paths: boolean // planned vs actual path for each trade
    stopOrder: "SL-M" | "SL"
    fill: "next_open" | "signal_close"
    lots: number // lots (futures) or units (small size) per trade
    size: "fixed" | "max" // fixed: `lots` each time · max: as many as the free margin allows
    maxTrades: number
    dayLimit: boolean // G4: cap entries per day at maxTrades (off: no limit)
    nextClose: boolean // X8: exit if the candle after the entry closes worse than the signal close
    noRoom: boolean
    onOpposite: "ignore" | "exit" | "reverse"
    entryUntil: string
    // Finance Trends rules (E2-E11, R1-R5, scalp, level break)
    entryFrom: string // opening watch: no entries before this time (E4)
    entryMin: number // E8: close at least this far past the level (0 = the band)
    entryMax: number // E2/E8: and at most this far (0 = no cap)
    trend: boolean // E7: with the day (above / below the 09:15 open)
    fvg: boolean // E5: fair value gap the trade's way
    failWait: boolean // E6: wait after a stopped trade
    rearm: boolean // E11: a level that paid waits for a retest
    confirm: "off" | "same" | "follow" // E10
    minReward: number // skip when the take profit is closer than this
    exitWait: boolean // no new entry on the candle that closed a trade
    srZones: boolean // R1-R5 drawn and used
    srBlock: boolean // R3
    srBet: boolean // R4
    scalp: boolean // SC1-SC5
    scalpRange: number
    scalpStart: number
    scalpTp: number
    scalpSl: number
    scalpGuard: "flat" | "same" | "none"
    lb: boolean // level break B1-B5
    lbDirection: "color" | "fade" | "break"
    lbTarget: "level" | "edge" | "points"
    lbTargetPts: number
    lbAfter: number
    lbStop: number
    lbRangeStop: boolean
    lbBodyCross: boolean
    // value area (V1-V4)
    va: boolean // value-area entries on (and drawn)
    vaLines: boolean // POC / VAH / VAL lines and the value-area shading
    vaBars: boolean // the profile's rows, sideways
    vaReject: boolean // V1/V2
    vaAccept: boolean // V3
    vaFailed: boolean // V4
    vaMode: "prev_day" | "developing"
    vaTarget: "poc" | "level"
    vaTimeframe: number
    vaHold: number
    vaStopBuffer: number
    vaBucket: number
    vaPct: number
    // 50/15 breakout (user, 7 Dec 2026)
    bodyMin: number // signal candle body ≥ this share of its range (0 = off)
    swingCross: number // price was on the other side of the level within this many minutes before the signal (0 = off)
    obFilter: boolean // needs an order block the trade's way, reached just before the signal
    bosFilter: boolean // needs a break of structure the trade's way shortly before the signal
    bosWindow: number // minutes
    bosKind: "any" | "bos" // BOS or CHoCH, or BOS only (with the trend)
    bosTimeframe: number // candle minutes the structure is read on
    confluence: "all" | "any" // with FVG and OB both on: both needed, or either one
    windows: string // entry windows "09:30-11:30,12:30-14:30" ("" = off)
    trail: "off" | "ladder" | "risk" | "points" // ladder: at the take profit the stop moves up to it, aim one level on
    trailPts: number
  }
  /** Everything else drawn on the chart. */
  chart: {
    candleCard: boolean
    legend: boolean // OHLC line at the top left
    sessions: boolean // shading of the strategy session windows
    running: boolean // running day high / low
    prevDay: boolean // PDH / PDL / PDC
    open: boolean // today's open
    trades: boolean // order fills, position and pending-order lines
    volume: boolean
    delta: boolean
    tpo: boolean
    fvg: boolean
    fvgHideFilled: boolean
    fvgAllDays: boolean
    // market structure (ported from Market Lab): BOS / CHoCH and order blocks
    structure: boolean // BOS / CHoCH lines
    bos: boolean
    choch: boolean
    swingLabels: boolean // HH / HL / LH / LL at each swing
    orderBlocks: boolean
    obHideBroken: boolean
    smcAllDays: boolean // off: the current day only
  }
}

export const DEFAULTS: ToolboxSettings = {
  opening: { enabled: true, combo: true, startLine: true, doji: true, levels: true, step: 50, band: true, bandPts: 15, moves: true, allDays: false, labels: true, bandLabels: false },
  trade: {
    e1: true, zones: true, skipped: false, outcomes: true, cross: "open", parallel: true, maxOpen: 2, timeframe: 1, direction: "both", target: "next_level",
    stop: "opposite_level", stopOn: "touch", stopOffset: 10, stopMax: 0, targetGap: 0, nearTarget: true, reasons: true, stopPts: 15, waitCandles: 5, check: "past_stop", hardStop: "opposite_level", targetFill: "touch",
    paths: true, stopOrder: "SL-M", fill: "next_open", lots: 1, size: "fixed", maxTrades: 2, dayLimit: true, nextClose: true, noRoom: true,
    onOpposite: "ignore", entryUntil: "15:00",
    entryFrom: "09:17", entryMin: 0, entryMax: 20, trend: false, fvg: false, failWait: false, rearm: false, confirm: "off", minReward: 0, exitWait: false,
    srZones: false, srBlock: true, srBet: true,
    scalp: false, scalpRange: 15, scalpStart: 60, scalpTp: 15, scalpSl: 15, scalpGuard: "flat",
    lb: false, lbDirection: "color", lbTarget: "level", lbTargetPts: 20, lbAfter: 5, lbStop: 0, lbRangeStop: false, lbBodyCross: true,
    va: false, vaLines: true, vaBars: true, vaReject: true, vaAccept: false, vaFailed: true, vaMode: "prev_day", vaTarget: "poc",
    vaTimeframe: 5, vaHold: 2, vaStopBuffer: 2, vaBucket: 5, vaPct: 70,
    bodyMin: 0, swingCross: 0, obFilter: false, bosFilter: false, bosWindow: 15, bosKind: "any", bosTimeframe: 1, confluence: "all", windows: "", trail: "off", trailPts: 20,
  },
  chart: {
    candleCard: true, legend: true, sessions: true, running: true, prevDay: true, open: true, trades: true,
    volume: true, delta: false, tpo: false, fvg: false, fvgHideFilled: false, fvgAllDays: false,
    structure: false, bos: true, choch: true, swingLabels: false, orderBlocks: false, obHideBroken: true, smcAllDays: false,
  },
}

const KEY = "nselab.toolbox"
let settings: ToolboxSettings = DEFAULTS
let loaded = false
let setupsList: OpeningSetup[] = []
let lastClose: number | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function load() {
  if (loaded || typeof window === "undefined") return
  loaded = true
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}")
    const oldStudies = JSON.parse(localStorage.getItem("nselab.studies") || "{}") // before the toolbox existed
    // one-time moves of saved rules onto new defaults; v2 (5 Dec 2026): E1 back to body crosses only
    const ver = Number(localStorage.getItem(`${KEY}.v`) || 0)
    if (ver < 2 && s.trade) s.trade = { ...s.trade, parallel: s.trade.parallel ?? true, cross: "open" }
    // v4 (6 Dec 2026): the best combo of the 2026 options search becomes the default. (v3 did the same but never
    // saved the result, so the old rules came back on the next load; v4 saves it below.)
    if (ver < 4 && s.trade) s.trade = { ...s.trade, stop: "opposite_level", stopMax: 0, targetGap: 0, maxTrades: 2, dayLimit: true, entryMax: 20 }
    localStorage.setItem(`${KEY}.v`, "4")
    settings = {
      opening: { ...DEFAULTS.opening, ...s.opening },
      chart: { ...DEFAULTS.chart, ...oldStudies, ...s.chart },
      // before 2026-12-05 there was no stopMax: move saved rules onto the user's trigger-candle stop once
      trade: { ...DEFAULTS.trade, ...s.trade, ...(s.trade && s.trade.stopMax === undefined ? { stop: "signal_candle" } : {}),
        // before parallel trades existed E1 read only body crosses: move saved rules onto real moves once
        ...(s.trade && s.trade.parallel === undefined ? { cross: "open_or_move" } : {}),
        // before stopOffset existed: move saved rules onto the best stop of the 2026 backtest once
        // (the deciding candle's low / high, on touch, no cap)
        ...(s.trade && s.trade.stopOffset === undefined ? { stop: "signal_candle", stopOn: "touch", stopMax: 0 } : {}) },
    }
    if (ver < 4 && s.trade) localStorage.setItem(KEY, JSON.stringify(settings))   // keep what the migrations changed
  } catch {}
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useToolbox() {
  load()
  return useSyncExternalStore(subscribe, () => settings, () => DEFAULTS)
}

export function setToolbox<K extends keyof ToolboxSettings>(group: K, patch: Partial<ToolboxSettings[K]>) {
  load()
  settings = { ...settings, [group]: { ...settings[group], ...patch } }
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {}
  emit()
}

/** The chart publishes the setups it fetched and the latest close so the toolbox can show "on this day". */
export function publishOpening(list: OpeningSetup[], close: number | null) {
  if (list === setupsList && close === lastClose) return
  setupsList = list
  lastClose = close
  snap = { setups: setupsList, close: lastClose }
  emit()
}
let snap: { setups: OpeningSetup[]; close: number | null } = { setups: [], close: null }
const EMPTY = { setups: [] as OpeningSetup[], close: null as number | null }
export function useOpeningDay() {
  return useSyncExternalStore(subscribe, () => snap, () => EMPTY)
}

/** The engine's Rules for the current toolbox settings. */
export function engineRules(s: ToolboxSettings) {
  const t = s.trade
  return {
    step: s.opening.step, band: s.opening.bandPts, entry_e1: t.e1, cross: t.cross, timeframe: t.timeframe,
    direction: t.direction, target: t.target, stop: t.stop, stop_on: t.stopOn, stop_offset: t.stopOffset, stop_pts: t.stopPts, stop_max: t.stopMax, target_gap: t.targetGap, near_target: t.nearTarget,
    wait_candles: t.stop === "points" ? t.waitCandles : 0, check: t.check, hard_stop: t.hardStop, target_fill: t.targetFill, stop_order: t.stopOrder, fill: t.fill, lots: t.lots, size: t.size,
    max_trades: t.dayLimit ? t.maxTrades : 0, next_close_exit: t.nextClose, no_room: t.noRoom, on_opposite: t.onOpposite, parallel: t.parallel, max_open: t.maxOpen, entry_until: t.entryUntil,
    entry_va: t.va, va_reject: t.vaReject, va_accept: t.vaAccept, va_failed: t.vaFailed, va_profile: t.vaMode, va_target: t.vaTarget,
    va_timeframe: t.vaTimeframe, va_hold: t.vaHold, va_stop_buffer: t.vaStopBuffer, va_bucket: t.vaBucket, va_pct: t.vaPct,
    entry_from: t.entryFrom, entry_min: t.entryMin, entry_max: t.entryMax, trend: t.trend, fvg: t.fvg, fail_wait: t.failWait, rearm: t.rearm,
    confirm: t.confirm, min_reward: t.minReward, exit_wait: t.exitWait, sr_zones: t.srZones, sr_block: t.srBlock, sr_bet: t.srBet,
    entry_scalp: t.scalp, scalp_range: t.scalpRange, scalp_start: t.scalpStart, scalp_tp: t.scalpTp, scalp_sl: t.scalpSl, scalp_guard: t.scalpGuard,
    entry_lb: t.lb, lb_direction: t.lbDirection, lb_target: t.lbTarget, lb_target_pts: t.lbTargetPts, lb_after: t.lbAfter, lb_stop: t.lbStop,
    lb_range_stop: t.lbRangeStop, lb_body_cross: t.lbBodyCross,
    body_min: t.bodyMin, swing_cross: t.swingCross, ob_filter: t.obFilter, bos_filter: t.bosFilter, bos_window: t.bosWindow, bos_kind: t.bosKind, bos_timeframe: t.bosTimeframe, confluence: t.confluence, windows: t.windows,
    trail: t.trail, trail_pts: t.trailPts,
  }
}

export type StrategySignal = {
  time: string; time_chart: number; closed_at: string; side: "BUY" | "SELL"; level: number; target: number | null; stop: number
  close: number; why?: string; take?: number | null; candle_stop?: number; va?: { poc: number; vah: number; val: number }; status: "entered" | "skipped" | "rejected" | "exit only"; reason?: string; rule: string
  outcome?: "right" | "wrong" | "open" | "pending"; outcome_points?: number; mfe?: number; mae?: number
  minutes?: number | null; resolved_at?: string | null; resolved_chart?: number | null
}
export type PredictionBlock = { right: number; wrong: number; open: number; pending: number; total: number; accuracy: number | null; points: number; avg_mfe: number | null; avg_mae: number | null }
export type StrategyPlan = {
  signals: StrategySignal[]; trades: StrategyTrade[]
  sr_zones?: SrZone[]
  predictions?: { all: PredictionBlock; entered: PredictionBlock; skipped: PredictionBlock }
}

export type SrZone = {
  kind: "resistance" | "support"; top: number; bottom: number; level: number; end: "open" | "third" | "broken"
  start: string; until: string; start_chart: number; until_chart: number
  occurrences: { time: string; time_chart: number; price: number; n: number }[]
}

let plan: StrategyPlan = { signals: [], trades: [] }
/** The chart publishes what the rules did so the Signals tab can list it. */
export function publishPlan(p: StrategyPlan) {
  plan = p
  emit()
}
const EMPTY_PLAN: StrategyPlan = { signals: [], trades: [] }
export function usePlan() {
  return useSyncExternalStore(subscribe, () => plan, () => EMPTY_PLAN)
}
export type StrategyTrade = {
  direction: "LONG" | "SHORT"; qty: number; entry_ts: string; entry_chart: number; entry_price: number
  exit_ts: string | null; exit_chart: number | null; exit_price: number; exit_reason: string; points: number
  gross: number; charges: number; net: number; level: number; target: number | null; stop: number; signal_close: number
  signal_ts?: string; signal_chart?: number | null; hard_stop?: number | null; rule?: string; take?: number | null
  ladder?: number; ladder_steps?: { time: string; time_chart: number; stop: number; next_take: number }[]
}

// the trade picked on the chart or in the Signals tab (by entry time)
let selectedTrade: string | null = null
let scrollAsk = 0
/** scroll: also bring it into view on the chart (picked from a list, not from the chart itself). */
export function selectTrade(key: string | null, scroll = false) {
  selectedTrade = key
  if (scroll) scrollAsk++
  emit()
}
export function useScrollAsk() {
  return useSyncExternalStore(subscribe, () => scrollAsk, () => 0)
}
export function useSelectedTrade() {
  return useSyncExternalStore(subscribe, () => selectedTrade, () => null)
}

/** Current settings, outside React. */
export function getToolbox() {
  load()
  return settings
}
