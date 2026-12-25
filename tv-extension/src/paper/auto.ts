/**
 * Auto paper trading on footprint imbalances (paper money only: nothing here can reach a broker).
 *
 *   Entry   a candle closes with a stacked imbalance zone, in the zone's own direction (green for a buy zone,
 *           red for a sell zone), at a 50 level: it touched the level and closed on the trade's side of it.
 *           A level gives one trade a side until price has reached another level.
 *   Stop    the signal candle's low for a buy, its high for a sell
 *   Exit    stop, target, or a closed candle with a zone on the opposite side
 *
 * Automatic levels come from the opening lines (a level every 50 points, a ±15 band around each) and from
 * the trend, which is the day's last real move past a band:
 *   with the trend      target = the next 50 level          stop = behind the last level's ±15 band
 *   otherwise           target = the next level's 15 band   stop = the last level itself
 */
import type { Verdict } from "../footprint/model.ts"
import { chartDir, classify, close, fmtTime, open, quoteTime, resSeconds, round2, type AutoPrefs, type Instrument, type PaperState, type Quote, type Trade } from "./model.ts"

export type Lines = { start: number; step: number; band: number }
export type Dir = 1 | -1
export type Ohlc = { o: number; h: number; l: number; c: number }

/** What the overlay posts for each chart. `candle` is the newest closed candle that has a footprint. */
export type Signal = {
  state: "ok" | "off" | "need-footprint" | "loading" | "intraday" | "other-day"
  quote: Quote
  candle: ({ t: number; prevT: number | null; verdict: Verdict } & Ohlc) | null
  lines: Lines | null
  doji: boolean
  trend: 0 | Dir
}

export const SETUP = "Imbalance (auto)"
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
    if (!a.seen || day(c.t) !== day(a.seen)) a.used = []
    const reached = touched(c, sig.lines)
    if (a.used.length && reached.some((p) => a.used.every((u) => Number(u.split("|")[0]) !== p))) a.used = []
    a.seen = c.t
    out.changed = true
    if (!follows) { a.acted = c.t; return out }
  }
  if (a.acted >= c.t || c.verdict === "none") return out
  a.acted = c.t
  out.changed = true
  const res = resSeconds(q.res)
  const at = quoteTime(q, now)
  const hhmm = fmtTime(c.t, tz).slice(11, 16)
  const say = (m: string) => { out.note = `${hhmm} ${m}`; return out }
  if (c.verdict === "both") return say("zones on both sides, skipped")
  const dir: Dir = c.verdict === "buy" ? 1 : -1
  const name = dir > 0 ? "buy imbalance" : "sell imbalance"
  const live = now - q.t < res + 120
  if (live ? now - (c.t + res) > Math.max(15, res / 4) : c.t !== q.t) return say(`${name} seen too late, skipped`)

  const held = autoPosition(st, q.symbol)
  if (held) {
    if (chartDir(held) === dir) return say(`${name}, already in the trade`)
    if (a.opposite === "ignore") return say(`${name}, waiting for stop or target`)
    const t = close(st, held.id, q.c, at, "Opposite imbalance")
    if (t) out.closed.push(t)
    if (a.opposite === "exit") return say(`${name}, exited`)
  }
  const nse = tz === "Asia/Kolkata"
  if (st.prefs.squareOff && nse && at.slice(11, 16) >= LAST_ENTRY) return say(`${name}, no new trades after ${LAST_ENTRY}`)
  if (a.trendOnly && sig.trend !== dir) return say(`${name}, skipped: not with the trend`)
  if (dir * (c.c - c.o) <= 0) return say(`${name}, skipped: the candle did not close ${dir > 0 ? "up" : "down"}`)
  let key = ""
  if (a.where === "levels") {
    const at = entryLevel(c, dir, sig, a.used)
    if (typeof at === "string") return say(`${name}, skipped: ${at}`)
    key = at.key
  }
  const o = order(classify(q), dir)
  if (!o) return say(`${name}, no trade: auto only buys options`)
  const plan = planLevels(q.c, dir, sig, a)
  if (typeof plan === "string") return say(`${name}, skipped. ${plan}`)
  const err = open(st, { inst: o.inst, quote: q, action: o.action, lots: a.lots, slPts: null, tgtPts: null, setup: SETUP })
  if (err) return say(`${name}, skipped. ${err}`)
  const p = st.positions[st.positions.length - 1]
  if (key) a.used = [...a.used, key]
  p.auto = true
  p.sl = plan.sl
  p.target = plan.target
  p.openedAt = at
  // another chart's smaller candle may have started before this entry: only later candles' highs and lows count
  p.barT = Math.max(q.t, c.t + res - 1)
  out.opened = true
  return say(`${name}, entered`)
}
