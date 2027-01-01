import assert from "node:assert/strict"
import { test } from "node:test"

import { deltaPct, fmtPct, renderDeltaRow } from "../src/footprint/delta.ts"

/** Buys and sells that give a known delta and volume. */
const of = (delta, volume) => ({ buy: (volume + delta) / 2, sell: (volume - delta) / 2 })

test("delta / volume, with numbers from a real footprint table", () => {
  assert.equal(fmtPct(deltaPct(of(-103086, 588300))), "−17.5%")
  assert.equal(fmtPct(deltaPct(of(87549, 837760))), "+10.5%")
  assert.equal(fmtPct(deltaPct(of(-548728, 1030000))), "−53.3%")
})
test("one-sided, balanced and empty candles", () => {
  assert.equal(deltaPct({ buy: 5, sell: 0 }), 100)
  assert.equal(deltaPct({ buy: 0, sell: 5 }), -100)
  assert.equal(deltaPct({ buy: 5, sell: 5 }), 0)
  assert.equal(deltaPct({ buy: 0, sell: 0 }), null)
  assert.equal(fmtPct(-0.01), "0.0%")      // no minus sign on a rounded zero
})
test("the row shows less text as candles get narrower, and skips candles off screen or with no volume", () => {
  const ctx = { toX: (t) => t, w: 500, h: 300, col: (v) => v }
  const c = [{ time: 100, ...of(-103086, 588300) }]
  assert.match(renderDeltaRow(ctx, c, 88), />−17\.5%</)
  assert.match(renderDeltaRow(ctx, c, 36), />−18%</)
  assert.doesNotMatch(renderDeltaRow(ctx, c, 10), /<text/)
  assert.match(renderDeltaRow(ctx, c, 10), /--loss/)
  assert.equal(renderDeltaRow(ctx, [{ time: 900, buy: 1, sell: 0 }, { time: 100, buy: 0, sell: 0 }], 88), "")
})
