import assert from "node:assert/strict"
import { test } from "node:test"

import { busiestPrice, findBubbles, percentRank, renderBubbles } from "../src/footprint/bubbles.ts"

const R = { measure: "either", look: 100, small: 75, medium: 90, large: 97, balanced: 5, near: null }
const before = Array.from({ length: 100 }, (_, i) => ({ time: i, total: i + 1, delta: 0 }))   // volumes 1..100
const candle = (buy, sell, o = {}) => ({ time: 200, live: false, rowSize: 5, poc: null, buy, sell, delta: buy - sell, rows: [{ price: 100, buy, sell }], ...o })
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
test("colour: the leading side, or balanced when delta is small", () => {
  assert.equal(one(candle(80, 20)).side, "buy")
  assert.equal(one(candle(20, 80)).side, "sell")
  assert.equal(one(candle(51, 49)).side, "even")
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
  const big = renderBubbles(ctx, [b], { size: 100, label: "volume" })
  assert.match(big, /cy="97.5" r="20" fill="--profit"/)
  assert.match(big, />1\.50M</)
  assert.doesNotMatch(renderBubbles(ctx, [b], { size: 30, label: "volume" }), /<text/)
  assert.equal(renderBubbles({ ...ctx, toX: () => 900 }, [b], { size: 100, label: "volume" }), "")
})
