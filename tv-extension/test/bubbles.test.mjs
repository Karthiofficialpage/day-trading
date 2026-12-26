import assert from "node:assert/strict"
import { test } from "node:test"

import { busiestPrice, findBubbles, percentRank, renderBubbles, strongestPrice } from "../src/footprint/bubbles.ts"

const R = { measure: "either", look: 100, three: false, small: 75, medium: 90, large: 97, balanced: 5, place: "strong", wait: 12, near: null }
const before = Array.from({ length: 100 }, (_, i) => ({ time: i, total: i + 1, delta: 0 }))   // volumes 1..100
const candle = (buy, sell, o = {}) => ({ time: 200, live: false, open: 100, close: 100 + Math.sign(buy - sell), high: 110, low: 90, rowSize: 5, poc: null, buy, sell, delta: buy - sell, rows: [{ price: 100, buy, sell }], ...o })
const one = (c, r = {}, b = before) => findBubbles([c], b, { ...R, ...r })[0]

test("percentile rank counts earlier values at or below", () => {
  assert.equal(percentRank([1, 2, 3, 4], 3), 75)
  assert.equal(percentRank([], 3), 0)
})
test("size follows the percentile, and an ordinary candle has no bubble", () => {
  const by = (v) => one(candle(v, 0), { measure: "volume" })?.tier
  assert.deepEqual([74, 75, 89, 90, 96, 97].map(by), [undefined, 1, 1, 2, 2, 3])
})
test("either takes the more unusual of volume and delta", () => {
  const b = before.map((x) => ({ ...x, delta: 1 }))
  assert.equal(one(candle(30, 10), { measure: "volume" }, b), undefined)
  assert.equal(one(candle(30, 10), {}, b).tier, 3)
  assert.equal(one(candle(10, 30), { measure: "delta" }, b).side, "sell")
})
test("colour: the leading side when the candle agrees, mixed when it does not or delta is small", () => {
  assert.equal(one(candle(80, 20)).side, "buy")
  assert.equal(one(candle(20, 80)).side, "sell")
  assert.equal(one(candle(51, 49)).side, "mixed")
  assert.equal(one(candle(80, 20, { close: 99 })).side, "mixed")     // buyers led, the candle fell
  assert.equal(one(candle(80, 20, { close: 100 })).side, "mixed")    // doji
})
test("only earlier candles count, never later ones, and too few give nothing", () => {
  assert.equal(findBubbles([candle(100, 0), candle(9999, 0, { time: 201 })], before, R)[0].tier, 3)
  assert.equal(one(candle(500, 0), {}, before.slice(0, 19)), undefined)
  assert.ok(one(candle(500, 0), {}, before.slice(0, 20)))
})
test("placed at the middle of the busiest row, TradingView's POC first", () => {
  const rows = [{ price: 100, buy: 1, sell: 1 }, { price: 105, buy: 9, sell: 9 }]
  assert.equal(busiestPrice({ rows, rowSize: 5, poc: null }), 107.5)
  assert.equal(busiestPrice({ rows, rowSize: 5, poc: 100 }), 102.5)
  assert.equal(busiestPrice({ rows: [], rowSize: 5, poc: null }), null)
})
test("only at the levels keeps bubbles inside a band", () => {
  const near = (start) => one(candle(500, 0), { near: { start, step: 50, band: 15 } })   // busiest price 102.5
  assert.ok(near(50))
  assert.ok(near(237.5))         // 187.5, 137.5, 87.5: exactly 15 away
  assert.equal(near(80), undefined)
})
test("drawn at its price; a number that does not fit is left out", () => {
  const ctx = { bars: [], toX: () => 50, toY: (p) => 200 - p, w: 100, h: 200, col: (v) => v }
  const b = one(candle(1.5e6, 0))
  const big = renderBubbles(ctx, [b], { size: 100, label: "volume", arrows: "big" })
  assert.match(big, /cy="97.5" r="20" fill="--profit"/)
  assert.match(big, />1\.50M</)
  assert.doesNotMatch(renderBubbles(ctx, [b], { size: 30, label: "volume", arrows: "big" }), /<text/)
  assert.equal(renderBubbles({ ...ctx, toX: () => 900 }, [b], { size: 100, label: "volume", arrows: "big" }), "")
})
test("three windows: 2 of the last 20, 50 and 100 must agree", () => {
  const flow = (f) => Array.from({ length: 100 }, (_, i) => ({ time: i, total: f(i), delta: 0 }))
  const seen = (f, three) => !!one(candle(50, 0), { measure: "volume", three }, flow(f))
  assert.equal(seen((i) => (i >= 80 ? 99 : 1), false), true)      // 80% of 100 are lower, but none of the last 20
  assert.equal(seen((i) => (i >= 80 ? 99 : 1), true), false)      // and only 60% of the last 50
  assert.equal(seen((i) => (i < 50 ? 99 : 1), false), false)
  assert.equal(seen((i) => (i < 50 ? 99 : 1), true), true)        // the last 20 and 50 agree
})
test("placed where the leading side won by the most, or at the candle's edge, or the busiest row", () => {
  const rows = [{ price: 90, buy: 5, sell: 40 }, { price: 95, buy: 200, sell: 190 }, { price: 100, buy: 60, sell: 5 }]
  const up = candle(265, 235, { rows }), down = candle(235, 265, { rows })
  assert.equal(strongestPrice(up), 102.5)
  assert.equal(strongestPrice(down), 92.5)
  assert.equal(strongestPrice({ ...up, delta: 0 }), 97.5)                       // no leader: the busiest row
  assert.deepEqual(["strong", "edge", "poc"].map((place) => one(up, { place }).price), [102.5, 90, 97.5])
  assert.equal(one(down, { place: "edge" }).price, 110)
})
test("a break is the first later closed candle to close beyond the bubble's candle, within the wait", () => {
  const k = (time, close, o = {}) => candle(1, 0, { time, close, ...o })
  const broke = (rest, r = {}) => findBubbles([candle(500, 0), ...rest], before, { ...R, ...r })[0].broke
  assert.equal(broke([k(201, 110), k(202, 90)]), null)                          // on the edge is not beyond
  assert.deepEqual(broke([k(201, 105), k(202, 89), k(203, 120)]), { time: 202, close: 89, up: false })
  assert.equal(broke([k(201, 111, { live: true })]), null)                      // still forming
  assert.equal(broke([k(201, 100), k(202, 111)], { wait: 1 }), null)
})
test("break arrows: one per candle and direction, by bubble size, or off", () => {
  const ctx = { bars: [], toX: (t) => t, toY: (p) => 200 - p, w: 500, h: 200, col: (v) => v }
  const b = { time: 10, live: false, price: 100, tier: 2, side: "sell", total: 9, delta: -9, broke: { time: 40, close: 120, up: true } }
  const heads = (list, arrows) => renderBubbles(ctx, list, { size: 100, label: "none", arrows }).split("nselab-broke").length - 1
  assert.deepEqual([heads([b, { ...b, time: 20 }], "big"), heads([{ ...b, tier: 1 }], "big"), heads([{ ...b, tier: 1 }], "all"), heads([b], "off")], [1, 0, 1, 0])
  assert.equal(heads([b, { ...b, broke: { ...b.broke, up: false } }], "big"), 2)
})
