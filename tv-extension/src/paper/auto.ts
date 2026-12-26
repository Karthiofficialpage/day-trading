/**
 * Auto paper trading on footprint imbalances (paper money only: nothing here can reach a broker).
 *
 *   Entry   a candle closes with a stacked imbalance zone, in the zone's own direction (green for a buy zone,
 *           red for a sell zone), at a 50 level: it touched the level and closed on the trade's side of it.
 *           A level gives one trade a side until price has reached another level.
 *   Retest  price has left a standing zone, comes back into it and closes out of it again in the zone's
 *           direction: one entry per zone, at any price
 *   Zone ahead  an unbroken opposite zone before the target becomes the target (its near edge), for both
 *           entries and both sides; closer than `minRoom` points there is no entry
 *   Stop    the signal candle's low for a buy, its high for a sell
 *   Exit    stop, target, or a closed candle with a zone on the opposite side
 *
 * Automatic levels come from the opening lines (a level every 50 points, a ±15 band around each) and from
 * the trend, which is the day's last real move past a band:
 *   with the trend      target = the next 50 level          stop = behind the last level's ±15 band
 *   otherwise           target = the next level's 15 band   stop = the last level itself
 */
import type { Stack, Verdict } from "../footprint/model.ts"
import { chartDir, classify, close, fmtTime, open, quoteTime, resSeconds, round2, type AutoPrefs, type Instrument, type PaperState, type Quote, type Trade } from "./model.ts"

export type Lines = { start: number; step: number; band: number; fromOpen?: boolean }   // fromOpen: counted from the day's open
export type Dir = 1 | -1
export type Ohlc = { o: number; h: number; l: number; c: number }

/** What the overlay posts for each chart. `candle` is the newest closed candle that has a footprint. */
export type Signal = {
  state: "ok" | "off" | "need-footprint" | "loading" | "intraday" | "other-day"
  quote: Quote
  candle: ({ t: number; prevT: number | null; verdict: Verdict } & Ohlc) | null
  zones: Standing[]        // unbroken after that candle
  lines: Lines | null
  doji: boolean
  trend: 0 | Dir
}

export const SETUP = "Imbalance (auto)"
export const RETEST = "Imbalance retest (auto)"

/** A zone no closed candle has closed through. `left` = price has since moved clear of it, so a return is a retest. */
export type Standing = { id: string; bull: boolean; bottom: number; top: number; rows: number; t: number; left: boolean }

/** After each closed candle, the zones still standing (the same break rule as the zones drawn on the chart). */
export function standingZones(candles: (Ohlc & { t: number; stacks: Stack[] })[]): Standing[][] {
  let now: Standing[] = []
  return candles.map((k) => {
    now = now.filter((z) => (z.bull ? k.c >= z.bottom : k.c <= z.top))
      .map((z) => (!z.left && (z.bull ? k.l > z.top : k.h < z.bottom) ? { ...z, left: true } : z))
    now = [...now, ...k.stacks.map((s) => ({ id: `${k.t}|${s.bull ? "b" : "s"}|${round2(s.bottom)}`, bull: s.bull, bottom: s.bottom, top: s.top, rows: s.rows, t: k.t, left: false }))]
    return now
  })
}

/** The nearest unbroken opposite zone ahead of a trade from `price`, and the points left before it (0 or less = inside it). */
export function zoneAhead(price: number, dir: Dir, zones: Standing[]): { zone: Standing; edge: number; room: number } | null {
  const far = (z: Standing) => dir * ((dir > 0 ? z.top : z.bottom) - price)
  return zones.filter((z) => z.bull !== dir > 0 && far(z) > 0)
    .map((zone) => { const edge = round2(dir > 0 ? zone.bottom : zone.top); return { zone, edge, room: round2(dir * (edge - price)) } })
    .sort((x, y) => x.room - y.room)[0] ?? null
}
export const zoneName = (z: Standing) => `${z.bull ? "buy" : "sell"} zone ${round2(z.bottom)}–${round2(z.top)}`

/** The zones this candle came back to and closed away from, in the direction of its colour. */
function retests(k: Ohlc & { t: number }, zones: Standing[], done: string[]): { dir: Dir; zones: Standing[] } | null {
  const dir: Dir | 0 = k.c > k.o ? 1 : k.c < k.o ? -1 : 0
  if (!dir) return null
  const hit = zones.filter((z) => z.bull === dir > 0 && z.left && z.t < k.t && !done.includes(z.id) && (dir > 0 ? k.l <= z.top && k.c > z.top : k.h >= z.bottom && k.c < z.bottom))
  return hit.length ? { dir, zones: hit } : null
}
const LAST_ENTRY = "15:15"

type Plan = { sl: number | null; target: number | null }

const noLines = (doji: boolean) => (doji ? "Doji opening: no lines today" : "No opening lines yet: open this day once on the 1-minute chart")

/** The levels a candle's high and low reach. */
export function touched(k: Ohlc, l: Lines | null): number[] {
  if (!l || !(l.step > 0)) return []
  const out: number[] = []
  for (let n = Math.ceil((k.l - l.start) / l.step); l.start + n * l.step <= k.h; n++) out.push(round2(l.start + n * l.step))
  return out
}

/** The level this signal trades at (nearest to the close), or why it is not an entry. */
function entryLevel(k: Ohlc, dir: Dir, sig: Signal, used: string[]): { key: string } | string {
  if (!sig.lines) return noLines(sig.doji)
  const at = touched(k, sig.lines).filter((p) => dir * (k.c - p) > 0).sort((a, b) => Math.abs(k.c - a) - Math.abs(k.c - b))[0]
  if (at == null) return "not at a level"
  const key = `${at}|${dir}`
  return used.includes(key) ? `${at} already traded on this side` : { key }
}

/** Stop and target for an entry at `price`, or why there are none. */
export function planLevels(price: number, dir: Dir, sig: Pick<Signal, "lines" | "doji" | "trend"> & { candle: Ohlc | null }, a: AutoPrefs): Plan | string {
  const withTrend = sig.trend === dir
  const stop = a.stop === "auto" ? (withTrend ? "band" : "level") : a.stop
  const target = a.target === "auto" ? (withTrend ? "level" : "band") : a.target
  const plan: Plan = { sl: null, target: null }
  if (stop === "candle") {
    if (!sig.candle) return "Waiting for a closed candle"
    plan.sl = round2(dir > 0 ? sig.candle.l : sig.candle.h)
    if (dir * (price - plan.sl) <= 0) return `Price is already past the signal candle's ${dir > 0 ? "low" : "high"}`
  }
  if (stop === "points") {
    if (!(a.stopPts > 0)) return "Set the stop points"
    plan.sl = round2(price - dir * a.stopPts)
  }
  if (target === "points") {
    if (!(a.targetPts > 0)) return "Set the target points"
    plan.target = round2(price + dir * a.targetPts)
  }
  const needLines = plan.sl == null || target === "level" || target === "band"
  if (!needLines) return plan
  const l = sig.lines
  if (!l || !(l.step > 0)) return noLines(sig.doji)
  // a level closer than this is as good as reached: take the next one
  const room = Math.min(5, l.step / 10)
  const x = (dir * (price - l.start)) / l.step          // levels from the starting line, counted in the trade's direction
  const at = (k: number) => l.start + dir * k * l.step
  if (stop === "level" || stop === "band") {
    for (let k = Math.floor(x); plan.sl == null; k--) {
      const p = stop === "band" ? at(k) - dir * l.band : at(k)
      if (dir * (price - p) >= room) plan.sl = round2(p)
    }
  }
  if (target === "level" || target === "band") {
    for (let k = Math.ceil(x); plan.target == null; k++) {
      // already inside the next level's band: its near edge is behind us, so aim for the level
      for (const p of target === "band" ? [at(k) - dir * l.band, at(k)] : [at(k)]) {
        if (dir * (p - price) >= room) { plan.target = round2(p); break }
      }
    }
  }
  return plan
}

/** The same, with an opposite zone ahead as the target when it comes first. */
export function planTrade(price: number, dir: Dir, sig: Signal, a: AutoPrefs): Plan | string {
  const plan = planLevels(price, dir, sig, a)
  const ahead = a.toZone ? zoneAhead(price, dir, sig.zones) : null
  if (typeof plan === "string" || !ahead) return plan
  if (ahead.room < a.minRoom) return `${zoneName(ahead.zone)} is too close (${ahead.room > 0 ? `${ahead.room} pts` : "price is in it"})`
  return plan.target == null || dir * (plan.target - ahead.edge) > 0 ? { ...plan, target: ahead.edge } : plan
}

/** What the auto trader buys or sells for a signal; null = this chart has no trade on that side. */
function order(inst: Instrument, dir: Dir): { inst: Instrument; action: "BUY" | "SELL" | "CE" | "PE" } | null {
  // index and futures charts: buy the ATM option (futures margin is out of reach for a small account)
  if (inst.kind === "index" || inst.kind === "futures") return { inst: { ...inst, kind: "index" }, action: dir > 0 ? "CE" : "PE" }
  // an option's own chart: buy it or leave it, never write it
  if (inst.kind === "options") return dir > 0 ? { inst, action: "BUY" } : null
  return { inst, action: dir > 0 ? "BUY" : "SELL" }
}

const symbolOf = (p: PaperState["positions"][number]) => (p.contract.kind === "model" ? p.contract.underlying : p.contract.symbol)
export const autoPosition = (st: PaperState, symbol: string) => st.positions.find((p) => p.auto && symbolOf(p) === symbol)

export type Step = { closed: Trade[]; opened: boolean; changed: boolean; note: string | null }

/** Runs on every signal message. Each closed candle can act once. `now` is in UTC seconds. */
export function autoStep(st: PaperState, sig: Signal, now = Date.now() / 1000): Step {
  const a = st.prefs.auto
  const q = sig.quote
  const out: Step = { closed: [], opened: false, changed: false, note: null }
  const c = sig.candle
  if (!a.on || q.symbol !== a.symbol || q.res !== a.res || sig.state !== "ok" || !c) return out
  const tz = q.tz || "Asia/Kolkata"
  const day = (t: number) => fmtTime(t, tz).slice(0, 10)
  if (c.t !== a.seen) {
    // just switched on, or replay jumped: start from here, never trade a candle that was already over
    const follows = a.seen > 0 && c.t > a.seen && (day(c.t) === day(a.seen) || c.prevT === a.seen)
    if (!a.seen || day(c.t) !== day(a.seen)) a.used = a.retested = []
    const reached = touched(c, sig.lines)
    if (a.used.length && reached.some((p) => a.used.every((u) => Number(u.split("|")[0]) !== p))) a.used = []
    a.seen = c.t
    out.changed = true
    if (!follows) { a.acted = c.t; return out }
  }
  if (a.acted >= c.t) return out
  const back = a.retest ? retests(c, sig.zones, a.retested) : null
  if (c.verdict === "none" && !back) return out
  a.acted = c.t
  out.changed = true
  const res = resSeconds(q.res)
  const at = quoteTime(q, now)
  const hhmm = fmtTime(c.t, tz).slice(11, 16)
  const say = (m: string) => { out.note = `${hhmm} ${m}`; return out }
  if (c.verdict === "both") return say("zones on both sides, skipped")
  const dir: Dir | 0 = c.verdict === "buy" ? 1 : c.verdict === "sell" ? -1 : 0
  const name = dir > 0 ? "buy imbalance" : dir < 0 ? "sell imbalance" : `retest of a ${zoneName(back!.zones[0])}`
  const live = now - q.t < res + 120
  if (live ? now - (c.t + res) > Math.max(15, res / 4) : c.t !== q.t) return say(`${name} seen too late, skipped`)

  const held = autoPosition(st, q.symbol)
  if (held) {
    if (!dir) return out                     // a retest never closes a trade, and one trade is open already
    if (chartDir(held) === dir) return say(`${name}, already in the trade`)
    if (a.opposite === "ignore") return say(`${name}, waiting for stop or target`)
    const t = close(st, held.id, q.c, at, "Opposite imbalance")
    if (t) out.closed.push(t)
    if (a.opposite === "exit") return say(`${name}, exited`)
  }
  const nse = tz === "Asia/Kolkata"
  if (st.prefs.squareOff && nse && at.slice(11, 16) >= LAST_ENTRY) return say(`${name}, no new trades after ${LAST_ENTRY}`)

  /** Opens the trade, or says why not. */
  const enter = (d: Dir, setup: string): string | null => {
    if (a.trendOnly && sig.trend !== d) return "not with the trend"
    const o = order(classify(q), d)
    if (!o) return "auto only buys options"
    const plan = planTrade(q.c, d, sig, a)
    if (typeof plan === "string") return plan
    const err = open(st, { inst: o.inst, quote: q, action: o.action, lots: a.lots, slPts: null, tgtPts: null, setup })
    if (err) return err
    const p = st.positions[st.positions.length - 1]
    p.auto = true
    p.sl = plan.sl
    p.target = plan.target
    p.openedAt = at
    // another chart's smaller candle may have started before this entry: only later candles' highs and lows count
    p.barT = Math.max(q.t, c.t + res - 1)
    out.opened = true
    return null
  }
  let why: string | null = null
  if (dir) {
    let key = ""
    if (dir * (c.c - c.o) <= 0) why = `the candle did not close ${dir > 0 ? "up" : "down"}`
    else if (a.where === "levels") {
      const lv = entryLevel(c, dir, sig, a.used)
      if (typeof lv === "string") why = lv
      else key = lv.key
    }
    why ??= enter(dir, SETUP)
    if (out.opened) {
      if (key) a.used = [...a.used, key]
      return say(`${name}, entered`)
    }
  }
  if (back) {
    const no = enter(back.dir, RETEST)
    // zones on top of each other are one place: the entry uses up all of them
    if (!no) {
      a.retested = [...a.retested, ...back.zones.map((z) => z.id)]
      return say(`retest of a ${zoneName(back.zones[0])}, entered`)
    }
    why ??= no
  }
  return say(`${name}, skipped: ${why}`)
}
