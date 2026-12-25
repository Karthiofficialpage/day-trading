/**
 * Auto paper trading on footprint imbalances (paper money only: nothing here can reach a broker).
 *
 *   Entry   a candle closes with a stacked imbalance zone: buy zone = long, sell zone = short
 *   Exit    target, stop, or a closed candle with a zone on the opposite side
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

/** What the overlay posts for each chart. `candle` is the newest closed candle that has a footprint. */
export type Signal = {
  state: "ok" | "off" | "need-footprint" | "loading" | "intraday" | "other-day"
  quote: Quote
  candle: { t: number; prevT: number | null; verdict: Verdict } | null
  lines: Lines | null
  doji: boolean
  trend: 0 | Dir
}

export const SETUP = "Imbalance (auto)"
const LAST_ENTRY = "15:15"

type Plan = { sl: number | null; target: number | null }

/** Stop and target for an entry at `price`, or why there are none. */
export function planLevels(price: number, dir: Dir, sig: Pick<Signal, "lines" | "doji" | "trend">, a: AutoPrefs): Plan | string {
  const withTrend = sig.trend === dir
  const stop = a.stop === "auto" ? (withTrend ? "band" : "level") : a.stop
  const target = a.target === "auto" ? (withTrend ? "level" : "band") : a.target
  const plan: Plan = { sl: null, target: null }
  if (stop === "points") {
    if (!(a.stopPts > 0)) return "Set the stop points"
    plan.sl = round2(price - dir * a.stopPts)
  }
  if (target === "points") {
    if (!(a.targetPts > 0)) return "Set the target points"
    plan.target = round2(price + dir * a.targetPts)
  }
  const needLines = stop !== "points" || target === "level" || target === "band"
  if (!needLines) return plan
  const l = sig.lines
  if (!l || !(l.step > 0)) return sig.doji ? "Doji opening: no lines today, use points instead" : "No opening lines yet: open this day once on the 1-minute chart"
  // a level closer than this is as good as reached: take the next one
  const room = Math.min(5, l.step / 10)
  const x = (dir * (price - l.start)) / l.step          // levels from the starting line, counted in the trade's direction
  const at = (k: number) => l.start + dir * k * l.step
  if (stop !== "points") {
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
  const o = order(classify(q), dir)
  if (!o) return say(`${name}, no trade: auto only buys options`)
  const plan = planLevels(q.c, dir, sig, a)
  if (typeof plan === "string") return say(`${name}, skipped. ${plan}`)
  const err = open(st, { inst: o.inst, quote: q, action: o.action, lots: a.lots, slPts: null, tgtPts: null, setup: SETUP })
  if (err) return say(`${name}, skipped. ${err}`)
  const p = st.positions[st.positions.length - 1]
  p.auto = true
  p.sl = plan.sl
  p.target = plan.target
  p.openedAt = at
  // another chart's smaller candle may have started before this entry: only later candles' highs and lows count
  p.barT = Math.max(q.t, c.t + res - 1)
  out.opened = true
  return say(`${name}, entered`)
}
