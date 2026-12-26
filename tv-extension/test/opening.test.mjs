import assert from "node:assert/strict"
import { test } from "node:test"

import { dayOpenSetup } from "../src/opening.ts"

const D = Date.UTC(2026, 11, 24) / 1000, at = (min) => D + (555 + min) * 60
const bar = (min, open, close) => ({ time: at(min), open, high: Math.max(open, close) + 5, low: Math.min(open, close) - 5, close, volume: 1 })

test("day's open: the levels start at the 09:15 open, whatever the candle did", () => {
  for (const close of [25400, 25500, 25450.35]) {   // red, green, doji
    const s = dayOpenSetup([bar(0, 25450.35, close), bar(1, close, close + 10)])
    assert.deepEqual([s.date, s.start, s.source, s.doji], ["2026-12-24", 25450.35, "open", false])
  }
})
test("day's open: a day without its 09:15 candle has no levels", () => {
  assert.equal(dayOpenSetup([bar(5, 25450, 25460)]), null)
  assert.equal(dayOpenSetup([]), null)
})
