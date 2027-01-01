import assert from "node:assert/strict"
import { test } from "node:test"

import { findAbsorption, renderAbsorption, renderAbsorptionTags } from "../src/footprint/absorption.ts"

const R = { minPct: 20, minVolume: 1 }
const before = Array.from({ length: 20 }, (_, i) => ({ time: i, total: 1000, delta: 0 }))
/** A 100-110 candle with this delta %, close and volume. */
const C = (pct, close, volume = 1000, live = false) =>
  ({ time: 100, live, high: 110, low: 100, close, buy: (volume * (100 + pct)) / 200, sell: (volume * (100 - pct)) / 200 })
const side = (c, r = R, b = before) => findAbsorption([c], b, r)[0]?.side ?? null

test("heavy selling that closes high is absorbed selling; heavy buying that closes low is absorbed buying", () => {
  assert.equal(side(C(-30, 108)), "selling")
  assert.equal(side(C(30, 102)), "buying")
})
test("price that followed the pressure, or closed at the middle, is not absorption", () => {
  assert.equal(side(C(-30, 102)), null)
  assert.equal(side(C(30, 108)), null)
  assert.equal(side(C(-30, 105)), null)
  assert.equal(side({ ...C(-30, 100), high: 100 }), null)      // no range at all
})
test("the % and the volume must both reach their limits", () => {
  assert.equal(side(C(-19, 108)), null)
  assert.equal(side(C(-20, 108)), "selling")
  assert.equal(side(C(-30, 108, 999)), null)
  assert.equal(side(C(-30, 108, 1400), { ...R, minVolume: 1.5 }), null)
})
test("no mark on the forming candle, without volume, or with too few candles before it", () => {
  assert.equal(side(C(-30, 108, 1000, true)), null)
  assert.equal(side(C(0, 108, 0)), null)
  assert.equal(side(C(-30, 108), R, before.slice(0, 4)), null)
})
test("selling absorbed is drawn under the candle, buying absorbed above it", () => {
  const ctx = { toX: (t) => t, toY: (p) => 1000 - p, w: 500, h: 1000, col: (v) => v }
  const draw = (c, spacing) => renderAbsorption(ctx, findAbsorption([c], before, R), spacing)
  assert.match(draw(C(-30, 108), 88), /M100 905 .*--profit.*Selling absorbed.*−30\.0%/)
  assert.match(draw(C(30, 102), 88), /M100 885 .*--loss.*Buying absorbed.*\+30\.0%/)
  assert.doesNotMatch(draw(C(30, 102), 10), /<text/)
})
test("the % row gets the same mark on top of the candle's box", () => {
  const ctx = { toX: (t) => t, toY: () => null, w: 500, h: 1000, col: (v) => v }
  const draw = (c, spacing) => renderAbsorptionTags(ctx, findAbsorption([c], before, R), spacing)
  assert.match(draw(C(-30, 108), 80), /y="981".*--profit.*y="976".*>▲ Absorbed</)
  assert.match(draw(C(30, 102), 40), /--loss.*>▼</)
  assert.equal(draw(C(30, 108), 80), "")
})
