import assert from "node:assert/strict"
import { test } from "node:test"

import { autoStep, planLevels } from "../src/paper/auto.ts"
import { tradesCsv } from "../src/paper/csv.ts"
import { tradeLines } from "../src/paper/lines.ts"
import { fresh, normalise, onQuote, stats, tradePoints } from "../src/paper/model.ts"

const T0 = Date.UTC(2026, 11, 24, 5, 0) / 1000        // 10:30 in India
const lines = { start: 26000, step: 50, band: 15 }
const IDX = { symbol: "NSE:NIFTY", type: "index" }
const quote = (t, c, x = {}) => ({ name: "NIFTY", description: "Nifty 50", tz: "Asia/Kolkata", res: "5", t, o: c, h: c, l: c, c, active: true, ...IDX, ...x })
const sig = (t, verdict, c = 26020, x = {}) => ({ state: "ok", quote: quote(t, c, x.q), candle: { t, prevT: t - 300, verdict }, lines, doji: false, trend: 0, ...x })
const account = (auto = {}, sym = IDX.symbol) => {
  const st = fresh()
  Object.assign(st.prefs.auto, { on: true, symbol: sym, res: "5" }, auto)
  return st
}
/** Old candles, as in bar replay: every candle on the chart is closed. */
const run = (st, ...signals) => signals.map((s) => { onQuote(st, s.quote); return autoStep(st, s) })
const plan = (price, dir, trend, a = {}) => {
  const p = planLevels(price, dir, { lines, doji: false, trend }, { ...fresh().prefs.auto, ...a })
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
  const none = (a, doji = false) => planLevels(100, 1, { lines: null, doji, trend: 0 }, { ...fresh().prefs.auto, ...a })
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
