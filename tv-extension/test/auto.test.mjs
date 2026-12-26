import assert from "node:assert/strict"
import { test } from "node:test"

import { autoStep, planLevels, standingZones, zoneAhead } from "../src/paper/auto.ts"
import { simulateDay } from "../src/paper/day.ts"
import { tradesCsv } from "../src/paper/csv.ts"
import { tradeLines } from "../src/paper/lines.ts"
import { bothPts, fresh, normalise, onQuote, stats, tradePoints } from "../src/paper/model.ts"

const T0 = Date.UTC(2026, 11, 24, 5, 0) / 1000        // 10:30 in India
const lines = { start: 26000, step: 50, band: 15 }
const IDX = { symbol: "NSE:NIFTY", type: "index" }
const quote = (t, c, x = {}) => ({ name: "NIFTY", description: "Nifty 50", tz: "Asia/Kolkata", res: "5", t, o: c, h: c, l: c, c, active: true, ...IDX, ...x })
const open = (verdict, c) => (verdict === "buy" ? c - 5 : verdict === "sell" ? c + 5 : c)     // closes in its zone's direction
const sig = (t, verdict, c = 26020, x = {}) => {
  const o = open(verdict, c)
  return { state: "ok", quote: quote(t, c, x.q), lines, zones: [], doji: false, trend: 0, ...x, candle: { t, prevT: t - 300, verdict, o, h: Math.max(o, c), l: Math.min(o, c), c, ...x.k } }
}
const account = (auto = {}, sym = IDX.symbol) => {
  const st = fresh()
  Object.assign(st.prefs.auto, { on: true, symbol: sym, res: "5", where: "all", stop: "auto" }, auto)
  return st
}
/** Old candles, as in bar replay: every candle on the chart is closed. */
const run = (st, ...signals) => signals.map((s) => { onQuote(st, s.quote); return autoStep(st, s) })
const plan = (price, dir, trend, a = {}) => {
  const p = planLevels(price, dir, { lines, doji: false, trend, candle: null }, { ...fresh().prefs.auto, stop: "auto", ...a })
  return typeof p === "string" ? p : [p.target, p.sl]
}

test("automatic levels: the 50 level with the trend, the 15 band otherwise", () => {
  assert.deepEqual(plan(26020, 1, 1), [26050, 25985])
  assert.deepEqual(plan(26020, 1, -1), [26035, 26000])
  assert.deepEqual(plan(26020, 1, 0), [26035, 26000])
  assert.deepEqual(plan(26030, -1, -1), [26000, 26065])
  assert.deepEqual(plan(26030, -1, 1), [26015, 26050])
  assert.deepEqual(plan(25980, 1, 1), [26000, 25935])      // below the starting line too
})
test("levels already reached are passed over", () => {
  assert.deepEqual(plan(26048, 1, 1), [26100, 25985])
  assert.deepEqual(plan(26040, 1, 0), [26050, 26000])      // inside the band: the level itself
  assert.deepEqual(plan(26002, 1, 0), [26035, 25950])      // 2 points is no room for a stop
  assert.deepEqual(plan(26000, 1, 1), [26050, 25985])
  assert.deepEqual(plan(26000, -1, -1), [25950, 26015])
})
test("points, none, and days without lines", () => {
  assert.deepEqual(plan(26020, -1, 0, { target: "points", targetPts: 30, stop: "points", stopPts: 12 }), [25990, 26032])
  const none = (a, doji = false) => planLevels(100, 1, { lines: null, doji, trend: 0, candle: null }, { ...fresh().prefs.auto, stop: "auto", ...a })
  assert.match(none({}), /1-minute chart/)
  assert.match(none({}, true), /Doji/)
  assert.deepEqual(none({ stop: "points", target: "none" }), { sl: 85, target: null })
})
test("enters on the imbalance and exits on the opposite one", () => {
  const st = account()
  const r = run(st, sig(T0, "buy"), sig(T0 + 300, "buy", 26020, { trend: 1 }))
  assert.equal(r[0].opened, false, "the candle that was already closed when it was switched on")
  assert.equal(r[1].opened, true)
  const p = st.positions[0]
  assert.deepEqual([p.label, p.target, p.sl, p.auto], ["NIFTY 26000 CE", 26050, 25985, true])
  assert.equal(run(st, sig(T0 + 300, "buy"))[0].opened, false, "one candle acts once")
  const [x] = run(st, sig(T0 + 600, "sell", 26040))
  assert.equal(x.closed[0].reason, "Opposite imbalance")
  assert.equal(tradePoints(x.closed[0]), 10)               // half of the 20 the index moved
  assert.equal(x.closed[0].points, 20)
  assert.equal(st.positions.length, 0)
})
test("reverse, keep, and trend only", () => {
  const go = (a, ...s) => { const st = account(a); run(st, sig(T0, "none"), ...s); return st }
  const two = [sig(T0 + 300, "buy"), sig(T0 + 600, "sell", 26022)]
  assert.equal(go({ opposite: "reverse" }, ...two).positions[0].label, "NIFTY 26000 PE")
  assert.equal(go({ opposite: "ignore" }, ...two).positions[0].label, "NIFTY 26000 CE")
  assert.equal(go({ trendOnly: true }, sig(T0 + 300, "buy", 26020, { trend: -1 })).positions.length, 0)
  assert.equal(go({}, sig(T0 + 300, "both")).positions.length, 0)
})
test("a hand-placed trade is left alone", () => {
  const st = account()
  run(st, sig(T0, "none"), sig(T0 + 300, "buy"))
  st.positions[0].auto = undefined
  const [r] = run(st, sig(T0 + 600, "sell"))
  assert.equal(r.closed.length, 0)
  assert.deepEqual(st.positions.map((p) => p.label), ["NIFTY 26000 CE", "NIFTY 26000 PE"])
})
test("futures charts buy the ATM option; an option chart is never sold", () => {
  const f = { symbol: "NSE:NIFTY1!", type: "futures" }, o = { symbol: "NSE:NIFTY261229C26000", type: "option" }
  const a = account({}, f.symbol)
  run(a, sig(T0, "none", 26020, { q: f }), sig(T0 + 300, "sell", 26020, { q: f }))
  assert.equal(a.positions[0].label, "NIFTY 26000 PE")
  assert.equal(onQuote(a, quote(T0 + 600, 25900, f))[0].reason, "Target")
  const b = account({ stop: "points", target: "points" }, o.symbol)
  const [, r] = run(b, sig(T0, "none", 120, { q: o }), sig(T0 + 300, "sell", 120, { q: o }))
  assert.match(r.note, /only buys/)
  run(b, sig(T0 + 600, "buy", 120, { q: o }))
  assert.deepEqual([b.positions[0].entry, b.positions[0].sl, b.positions[0].target], [120, 105, 170])
})
test("other charts, replay jumps, late signals and the end of the day do not trade", () => {
  const st = account()
  run(st, sig(T0, "none"), sig(T0 + 300, "buy", 26020, { q: { res: "1" } }), sig(T0 - 86400, "buy"), sig(T0 + 3 * 86400, "buy"))
  assert.equal(st.positions.length, 0)
  const live = (late) => { const s = account({ seen: T0, acted: T0 }); return autoStep(s, { ...sig(T0 + 300, "buy"), quote: quote(T0 + 600, 26020) }, T0 + 600 + late) }
  assert.equal(live(5).opened, true)
  assert.match(live(200).note, /too late/)
  const end = Date.UTC(2026, 11, 24, 9, 45) / 1000
  const e = account()
  assert.match(run(e, sig(end - 300, "none"), sig(end, "buy"))[1].note, /after 15:15/)
})
test("a smaller chart's candle from before the entry cannot hit the stop", () => {
  const st = account({ seen: T0, acted: T0 })
  autoStep(st, { ...sig(T0 + 300, "buy"), quote: quote(T0 + 300, 26020) }, T0 + 601)
  assert.equal(st.positions.length, 1)
  assert.equal(onQuote(st, quote(T0 + 540, 26020, { res: "1", l: 25900 })).length, 0)
  assert.equal(onQuote(st, quote(T0 + 600, 26020, { res: "1", l: 25900 }))[0].reason, "Stop loss")
})
test("points reach the stats, the CSV and the chart lines; older accounts still load", () => {
  const st = account()
  run(st, sig(T0, "none"), sig(T0 + 300, "buy"), sig(T0 + 600, "sell", 26030))
  assert.equal(stats(st.trades).pricePoints, 5)
  assert.equal(stats(st.trades).bySetup[0].pts, 5)
  assert.match(tradesCsv(st), /price_points,auto\r\n.*,5,yes\r\n/)
  const [l] = tradeLines(st)
  assert.deepEqual([l.entry, l.exit, l.pts, l.auto], [26020, 26030, 5, true])
  const old = JSON.parse(JSON.stringify(st))
  delete old.prefs.auto
  delete old.prefs.lines
  assert.equal(normalise(old).prefs.auto.on, false)
  assert.equal(normalise(old).prefs.lines, true)
})

const DAY_RULES = { lots: 1, where: "all", toZone: true, minRoom: 10, retest: false, target: "auto", targetPts: 50, stop: "auto", stopPts: 15, opposite: "exit", trendOnly: false }
const candle = (i, c, verdict = "none", x = {}) => ({ t: T0 + i * 300, o: open(verdict, c), h: Math.max(open(verdict, c), c), l: Math.min(open(verdict, c), c), c, verdict, stacks: [], trend: 0, ...x })
test("day results: a whole old day at once, first candle included, same as stepping through it", () => {
  const cs = [candle(0, 26020, "buy", { trend: 1 }), candle(1, 26030), candle(2, 26040, "sell"), candle(3, 26030, "sell"), candle(4, 26020, "none", { h: 26060 }), candle(5, 26020, "buy")]
  const r = simulateDay(quote(T0 + 9e5, 1), cs, lines, false, DAY_RULES)
  assert.deepEqual(r.trades.map((t) => [t.label, t.reason, tradePoints(t)]), [["NIFTY 26000 CE", "Opposite imbalance", 10], ["NIFTY 26050 PE", "Stop loss", -10]])
  assert.equal(r.trades[0].entryAt, "2026-12-24 10:30:00")
  assert.equal(r.points, 0)
  assert.equal(r.orders, 5)       // two closed trades and one still open
  assert.equal(r.open.label, "NIFTY 26000 CE")
  assert.deepEqual(r.lines.map((l) => l.sim), [1, 2, 3])
})
test("day results: today's candles keep their own times, and the day is squared off", () => {
  const now = Math.floor(Date.now() / 1000)
  const r = simulateDay(quote(now, 1), [{ ...candle(0, 26020, "buy"), t: now - 300 }], null, false, { ...DAY_RULES, stop: "points", target: "none" }, { squareOff: false })
  assert.equal(Date.parse(r.open.at.replace(" ", "T") + "+05:30") / 1000, now - 300)
  const end = simulateDay(quote(T0, 1), [candle(0, 26020, "buy"), candle(58, 26025)], lines, false, DAY_RULES)
  assert.equal(end.trades[0].reason, "Square-off")
})
test("day results: a day without opening lines says why it did not trade", () => {
  const r = simulateDay(quote(T0, 1), [candle(0, 26020, "buy")], null, false, DAY_RULES)
  assert.equal(r.trades.length, 0)
  assert.match(r.skipped[0], /1-minute chart/)
})

const AT = { where: "levels", stop: "candle", target: "none" }
const step = (st, i, verdict, c, k) => run(st, sig(T0 + i * 300, verdict, c, { k }))[0]
test("enters only at a 50 level, with the stop at the signal candle's low or high", () => {
  const st = account(AT)
  step(st, 0, "none")
  assert.match(step(st, 1, "buy", 26030).note, /not at a level/)
  assert.match(step(st, 2, "buy", 25999, { o: 25990, h: 26001, l: 25985 }).note, /not at a level/)      // touched it, closed below
  assert.match(step(st, 3, "buy", 26004, { o: 26010, h: 26012, l: 25998 }).note, /did not close up/)
  assert.equal(step(st, 4, "buy", 26008, { o: 25997, h: 26009, l: 25994 }).opened, true)
  assert.equal(st.positions[0].sl, 25994)
  const [out] = onQuote(st, quote(T0 + 5 * 300, 25996, { l: 25993, h: 26008, o: 26008 }))
  assert.deepEqual([out.reason, out.exitUnder], ["Stop loss", 25994])
  const pe = account(AT)
  step(pe, 0, "none")
  step(pe, 1, "sell", 26045, { o: 26052, h: 26056, l: 26044 })
  assert.deepEqual([pe.positions[0].label, pe.positions[0].sl], ["NIFTY 26050 PE", 26056])
})
test("a level gives one trade a side until price reaches another level", () => {
  const st = account(AT)
  const buy = (i) => step(st, i, "buy", 26008, { o: 25997, h: 26009, l: 25994 })
  step(st, 0, "none")
  assert.equal(buy(1).opened, true)
  assert.equal(step(st, 2, "sell", 26004, { o: 26008, h: 26008, l: 26003 }).closed.length, 1)
  assert.match(buy(3).note, /already traded/)
  assert.equal(step(st, 4, "sell", 25995, { o: 26004, h: 26005, l: 25994 }).opened, true, "the other side is free")
  onQuote(st, quote(T0 + 1500, 26006))
  step(st, 5, "none", 26052, { o: 26040, h: 26053, l: 26040 })
  assert.equal(buy(6).opened, true)
})
test("saved rules from before move to the candle stop once, and later choices stay", () => {
  const st = fresh()
  st.prefs.auto.stop = "auto"
  delete st.prefs.auto.where
  const up = normalise(JSON.parse(JSON.stringify(st)))
  assert.deepEqual([up.prefs.auto.stop, up.prefs.auto.where], ["candle", "levels"])
  up.prefs.auto.stop = "level"
  assert.equal(normalise(up).prefs.auto.stop, "level")
})
test("day results: the starting line is not used before 09:17", () => {
  const t = Date.UTC(2026, 11, 24, 3, 45) / 1000
  const k = (i) => ({ t: t + i * 60, o: 25997, h: 26009, l: 25994, c: 26008, verdict: "buy", stacks: [], trend: 0 })
  const r = simulateDay(quote(t, 1, { res: "1" }), [k(0), k(1)], lines, false, { ...DAY_RULES, ...AT })
  assert.deepEqual([r.trades.length, r.open.at], [0, "2026-12-24 09:16:00"])
})
test("day results: levels from the day's open are used from the first candle", () => {
  const t = Date.UTC(2026, 11, 24, 3, 45) / 1000
  const k = (i) => ({ t: t + i * 60, o: 25997, h: 26009, l: 25994, c: 26008, verdict: "buy", stacks: [], trend: 0 })
  const r = simulateDay(quote(t, 1, { res: "1" }), [k(0)], { ...lines, fromOpen: true }, false, { ...DAY_RULES, ...AT })
  assert.deepEqual([r.trades.length, r.open.at], [0, "2026-12-24 09:15:00"])
})

const Z = (bull, bottom, top) => ({ bull, bottom, top, rows: 3 })
const standing = (bull, bottom, top, x = {}) => ({ id: `${bull}${bottom}`, ...Z(bull, bottom, top), t: T0, left: false, ...x })
test("zones stand until a close goes through them, and are left once price is clear", () => {
  const k = (i, l, h, c, stacks = []) => ({ t: i, o: c, h, l, c, stacks })
  const s = standingZones([k(1, 100, 120, 118, [Z(true, 105, 110)]), k(2, 108, 120, 115), k(3, 111, 120, 115), k(4, 100, 116, 105), k(5, 100, 106, 104)])
  assert.deepEqual(s.map((zs) => zs.map((z) => z.left)), [[false], [false], [true], [true], []])
})
test("the nearest unbroken opposite zone ahead, and the room before it", () => {
  const at = (price, dir, ...zones) => { const z = zoneAhead(price, dir, zones); return z && [z.edge, z.room] }
  const sell = standing(false, 26030, 26036), buy = standing(true, 26010, 26015)
  assert.deepEqual(at(26008, 1, standing(false, 26060, 26066), sell, buy), [26030, 22])
  assert.deepEqual(at(26040, -1, sell, buy), [26015, 25])
  assert.deepEqual(at(26033, 1, sell), [26030, -3])         // price is inside it
  assert.equal(at(26040, 1, sell), null)                    // behind the trade
})
test("an opposite zone ahead becomes the target, both ways, unless it is too close", () => {
  const buy = (zones, a = {}, c = 26008) => {
    const st = account({ ...AT, target: "level", ...a })
    step(st, 0, "none")
    const [r] = run(st, sig(T0 + 300, "buy", c, { k: { o: 25997, h: c + 1, l: 25994 }, zones }))
    return r.opened ? st.positions[0].target : r.note
  }
  const sell = standing(false, 26030, 26036)
  assert.equal(buy([sell]), 26030)
  assert.equal(buy([sell], { target: "none" }), 26030)
  assert.equal(buy([standing(false, 26060, 26066)]), 26050)                  // past the target: nothing changes
  assert.equal(buy([sell], {}, 26020), 26030)                                // exactly 10 away
  assert.match(buy([sell], {}, 26021), /sell zone 26030–26036 is too close \(9 pts\)/)
  assert.equal(buy([sell], { minRoom: 5 }, 26021), 26030)
  assert.match(buy([sell], {}, 26032), /price is in it/)
  assert.equal(buy([sell], { toZone: false }, 26021), 26050)
  const st = account({ ...AT, target: "level" })
  step(st, 0, "none")
  run(st, sig(T0 + 300, "sell", 26045, { k: { o: 26052, h: 26056, l: 26044 }, zones: [standing(true, 26015, 26022)] }))
  assert.deepEqual([st.positions[0].label, st.positions[0].target], ["NIFTY 26050 PE", 26022])
})
test("up to the sell zone, back down to the buy zone, and up again", () => {
  const zones = [standing(true, 26000, 26005, { left: true }), standing(false, 26040, 26046, { left: true })]
  const st = account({ ...AT, target: "level" })
  step(st, 0, "none")
  const go = (i, c, k) => run(st, sig(T0 + i * 300, "none", c, { k, zones, q: k }))[0]
  assert.equal(go(1, 26010, { o: 26006, h: 26011, l: 26003 }).opened, true)
  assert.equal(st.positions[0].target, 26040)
  assert.equal(go(2, 26036, { o: 26037, h: 26042, l: 26034 }).opened, true, "target hit, and the same candle turned down from the sell zone")
  assert.deepEqual([st.trades[0].reason, st.trades[0].points], ["Target", 30])
  assert.deepEqual([st.positions[0].label, st.positions[0].target], ["NIFTY 26050 PE", 26005])
  go(3, 26012, { o: 26036, h: 26037, l: 26004 })
  assert.deepEqual([st.trades[1].reason, st.trades[1].points], ["Target", 31])
  assert.equal(go(4, 26010, { o: 26006, h: 26011, l: 26003 }).opened, false, "one retest entry per zone")
})
test("a retest gives one entry per zone, and zones on top of each other count as one", () => {
  const zones = [standing(true, 26015, 26020, { left: true }), standing(true, 26017, 26022, { left: true })]
  const back = { o: 26023, h: 26027, l: 26019 }
  const go = (st, i, k, x = {}) => run(st, sig(T0 + i * 300, "none", 26026, { k, zones, ...x }))[0]
  const st = account({ ...AT, retest: true })
  step(st, 0, "none")
  assert.equal(go(st, 1, { ...back, l: 26024 }).opened, false)                 // did not reach the zone
  assert.equal(go(st, 2, { ...back, o: 26029 }).opened, false)                 // reached it but closed down
  assert.equal(go(st, 3, back).opened, true)
  assert.deepEqual([st.positions[0].setup, st.positions[0].sl], ["Imbalance retest (auto)", 26019])
  onQuote(st, quote(T0 + 1200, 26018))
  assert.equal(st.positions.length, 0)
  assert.equal(go(st, 5, back).opened, false, "both zones have had their retest")
  const other = (a, x) => { const s = account({ ...AT, ...a }); step(s, 0, "none"); return go(s, 1, back, x).opened }
  assert.equal(other({ retest: false }), false)
  assert.equal(other({}, { zones: [standing(true, 26015, 26020)] }), false)      // price never left it
  assert.equal(other({}, { zones: [...zones, standing(false, 26035, 26040)] }), false)   // 9 points: too close
})
test("a sell zone retest buys the PE", () => {
  const st = account(AT)
  step(st, 0, "none")
  run(st, sig(T0 + 300, "none", 26026, { k: { o: 26029, h: 26032, l: 26025 }, zones: [standing(false, 26030, 26035, { left: true })] }))
  assert.deepEqual([st.positions[0].label, st.positions[0].sl], ["NIFTY 26050 PE", 26032])
})
test("the full chart move is shown beside the modelled option's points", () => {
  const r = simulateDay(quote(T0, 1), [candle(0, 26020, "sell"), candle(1, 26020.75, "buy")], null, false, { ...DAY_RULES, stop: "points", target: "none" })
  assert.deepEqual([r.moved, r.points, r.modelled, r.trades[0].exit], [-0.75, -0.35, true, 99.65])
  assert.equal(bothPts("NIFTY 26000 PE", -0.75, -0.35, true), "NIFTY −0.75 (option −0.35)")
  assert.equal(bothPts("NIFTY 29 Dec 26000 CE", 5, 5, false), "+5.00 pts")
  assert.equal(simulateDay(quote(T0, 1, { symbol: "NSE:NIFTY261229C26000", type: "option" }), [], null, false, DAY_RULES).modelled, false)
})
