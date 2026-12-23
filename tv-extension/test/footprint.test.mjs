// node --test tv-extension/test/   (Node 22.18+ strips the types itself)
import assert from "node:assert/strict"
import { test } from "node:test"

import { buildRows, findStacks, findZones, footprintCsv, RULES, verdict } from "../src/footprint/model.ts"

const L = (price, sellVolume, buyVolume) => ({ price, sellVolume, buyVolume })
const imb = (rows) => rows.map((r) => (r.buyImb ? "B" : "") + (r.sellImb ? "S" : "") || "-").join(" ")

test("buys are compared with the sells one row below, and must be more than 3x", () => {
  assert.equal(imb(buildRows([L(100, 10, 0), L(105, 50, 31)], 5, RULES)), "- B")
  assert.equal(imb(buildRows([L(100, 10, 0), L(105, 50, 30)], 5, RULES)), "- -")     // exactly 3x is not past it
  assert.equal(imb(buildRows([L(100, 50, 0), L(105, 1, 31)], 5, RULES)), "- -")   // same row does not matter
})
test("sells are compared with the buys one row above", () => {
  assert.equal(imb(buildRows([L(100, 31, 500), L(105, 5, 10)], 5, RULES)), "S -")
  assert.equal(imb(buildRows([L(100, 30, 500), L(105, 5, 10)], 5, RULES)), "- -")
})
test("the outer sides have no neighbour, so no imbalance", () => {
  assert.equal(imb(buildRows([L(100, 0, 900), L(105, 900, 0)], 5, RULES)), "- -")
})
test("zeros, minimal volume, gaps and row order", () => {
  const ls = [L(110, 0, 9), L(100, 0, 0)]                                            // 105 did not trade
  assert.equal(imb(buildRows(ls, 5, RULES)), "- - B")
  assert.equal(imb(buildRows(ls, 5, { ...RULES, ignoreZeros: true })), "- - -")
  assert.equal(imb(buildRows(ls, 5, { ...RULES, minVolume: 9 })), "- - -")
  assert.equal(buildRows([L(0.1, 1, 1), L(0.30000000000000004, 1, 1), L(0.2, 1, 1)], 0.1, RULES).length, 3)
})
test("three in a row make a zone; two do not", () => {
  const up = (n) => buildRows([L(100, 1, 1), ...Array.from({ length: n }, (_, i) => L(105 + i * 5, 1, 10))], 5, RULES)
  assert.deepEqual(findStacks(up(2), 5, 3), [])
  assert.deepEqual(findStacks(up(3), 5, 3), [{ bull: true, bottom: 105, top: 120, rows: 3 }])
  const down = buildRows([L(100, 10, 1), L(105, 10, 1), L(110, 10, 1), L(115, 1, 1)], 5, RULES)
  const s = findStacks(down, 5, 3)
  assert.deepEqual(s, [{ bull: false, bottom: 100, top: 115, rows: 3 }])
  assert.equal(verdict({ stacks: s }), "sell")
})
test("a zone breaks on a closed candle's close through it, not on a wick or the forming candle", () => {
  const c = [{ time: 1, live: false, stacks: [{ bull: true, bottom: 105, top: 120, rows: 3 }] }]
  const bars = [{ time: 1, close: 90 }, { time: 2, close: 105 }, { time: 3, close: 104 }]
  assert.equal(findZones(c, bars, null)[0].brokenAt, 3)
  assert.equal(findZones(c, bars, 3)[0].brokenAt, null)
})
test("csv has one line per row, high to low", () => {
  const rows = buildRows([L(100, 1, 1), L(105, 1, 10)], 5, RULES)
  const out = footprintCsv("NSE:NIFTY1!", "5", [{ time: 0, live: false, rowSize: 5, rows, delta: 9, cvd: 9, poc: 105 }]).trim().split("\r\n")
  assert.equal(out.length, 3)
  assert.equal(out[1], '1970-01-01 00:00:00,"NSE:NIFTY1!",5,yes,105,110,1,10,buy,9,9,105')
})
