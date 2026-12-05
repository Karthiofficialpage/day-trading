/**
 * TPO / market profile per session: 30-minute periods (A, B, C...), how many periods traded at
 * each price row, point of control (POC), 70% value area (VAH/VAL) and the initial balance (first hour).
 */
import type { Bar } from "@/lib/api"

export type TpoRow = { price: number; letters: string; count: number }
export type TpoProfile = {
  day: number
  start: number // chart time of the first bar
  end: number // chart time of the last bar
  rows: TpoRow[] // low -> high
  step: number
  poc: number
  vah: number
  val: number
  ibHigh: number
  ibLow: number
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const DAY = 86400

/** Row size: about 40-80 rows a day for NIFTY. */
export function tpoStep(bars: Bar[]) {
  const ranges: number[] = []
  let day = -1, hi = -Infinity, lo = Infinity
  for (const b of bars) {
    const d = Math.floor(b.time / DAY)
    if (d !== day && day >= 0) {
      ranges.push(hi - lo)
      hi = -Infinity
      lo = Infinity
    }
    day = d
    hi = Math.max(hi, b.high)
    lo = Math.min(lo, b.low)
  }
  if (hi > lo) ranges.push(hi - lo)
  ranges.sort((a, b) => a - b)
  const median = ranges[Math.floor(ranges.length / 2)] || 100
  const raw = median / 50
  const nice = [1, 2, 2.5, 5, 10, 20, 25, 50, 100]
  return nice.find((n) => n >= raw) ?? 100
}

export function buildProfiles(bars: Bar[], step = tpoStep(bars)): TpoProfile[] {
  const byDay = new Map<number, Bar[]>()
  for (const b of bars) {
    const d = Math.floor(b.time / DAY)
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d)!.push(b)
  }
  const out: TpoProfile[] = []
  for (const [day, bs] of byDay) {
    const rows = new Map<number, Set<number>>()
    let ibHigh = -Infinity, ibLow = Infinity
    for (const b of bs) {
      const minute = Math.floor((b.time % DAY) / 60) - 555
      const period = Math.max(0, Math.floor(minute / 30))
      if (period < 2) {
        ibHigh = Math.max(ibHigh, b.high)
        ibLow = Math.min(ibLow, b.low)
      }
      for (let p = Math.floor(b.low / step) * step; p <= b.high; p += step) {
        const key = Math.round(p * 100) / 100
        if (!rows.has(key)) rows.set(key, new Set())
        rows.get(key)!.add(period)
      }
    }
    const sorted = [...rows.entries()].sort((a, b) => a[0] - b[0])
    const list: TpoRow[] = sorted.map(([price, set]) => ({
      price,
      count: set.size,
      letters: [...set].sort((a, b) => a - b).map((i) => LETTERS[i % 26]).join(""),
    }))
    if (!list.length) continue
    // POC: most TPOs (ties -> closest to the middle)
    const mid = (list[0].price + list[list.length - 1].price) / 2
    let pocIdx = 0
    list.forEach((r, i) => {
      const best = list[pocIdx]
      if (r.count > best.count || (r.count === best.count && Math.abs(r.price - mid) < Math.abs(best.price - mid))) pocIdx = i
    })
    // value area: grow from the POC until 70% of all TPOs are inside
    const total = list.reduce((a, r) => a + r.count, 0)
    let lo = pocIdx, hi = pocIdx, inside = list[pocIdx].count
    while (inside < total * 0.7 && (lo > 0 || hi < list.length - 1)) {
      const up = hi < list.length - 1 ? list[hi + 1].count : -1
      const dn = lo > 0 ? list[lo - 1].count : -1
      if (up >= dn) inside += list[++hi].count
      else inside += list[--lo].count
    }
    out.push({
      day, start: bs[0].time, end: bs[bs.length - 1].time, rows: list, step,
      poc: list[pocIdx].price, vah: list[hi].price + step, val: list[lo].price,
      ibHigh, ibLow,
    })
  }
  return out
}

/** SVG for the profiles that are on screen. */
export function renderProfiles(
  profiles: TpoProfile[],
  toX: (time: number) => number | null,
  toY: (price: number) => number | null,
  w: number,
  colors: { fill: string; poc: string; va: string; ib: string; text: string; bg: string },
) {
  let out = ""
  for (const p of profiles) {
    const x0 = toX(p.start)
    const x1 = toX(p.end)
    if (x0 == null || x1 == null || x1 < 0 || x0 > w) continue
    const width = Math.max(30, (x1 - x0) * 0.45)
    const maxCount = Math.max(...p.rows.map((r) => r.count))
    const yTop = toY(p.rows[p.rows.length - 1].price + p.step)
    const yBot = toY(p.rows[0].price)
    if (yTop == null || yBot == null) continue
    const rowH = Math.abs(yBot - yTop) / p.rows.length
    const letters = rowH >= 9 && width / maxCount >= 6
    for (const r of p.rows) {
      const y = toY(r.price + p.step)
      if (y == null) continue
      const inVa = r.price >= p.val && r.price < p.vah
      const len = (r.count / maxCount) * width
      if (letters) {
        out += `<text x="${x0}" y="${y + rowH - 1.5}" font-size="${Math.min(11, rowH)}" font-family="ui-monospace, monospace" fill="${r.price === p.poc ? colors.poc : inVa ? colors.va : colors.text}" textLength="${Math.min(len, r.letters.length * 7)}">${r.letters}</text>`
      } else {
        out += `<rect x="${x0}" y="${y}" width="${len}" height="${Math.max(1, rowH - 0.5)}" fill="${r.price === p.poc ? colors.poc : inVa ? colors.va : colors.fill}" fill-opacity="${r.price === p.poc ? 0.55 : 0.28}"/>`
      }
    }
    const line = (price: number, col: string, dash: string, label: string) => {
      const y = toY(price)
      if (y == null) return ""
      return `<line x1="${x0}" x2="${Math.min(w, x1)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="1" stroke-dasharray="${dash}"/>` +
        `<text x="${Math.min(w, x1) - 4}" y="${y - 3}" font-size="10" text-anchor="end" fill="${col}" paint-order="stroke" stroke="${colors.bg}" stroke-width="3">${label}</text>`
    }
    out += line(p.poc + p.step / 2, colors.poc, "", "POC")
    out += line(p.vah, colors.va, "4 3", "VAH")
    out += line(p.val, colors.va, "4 3", "VAL")
    const ih = toY(p.ibHigh), il = toY(p.ibLow)
    if (ih != null && il != null && Number.isFinite(p.ibHigh)) {
      out += `<line x1="${x0 - 3}" x2="${x0 - 3}" y1="${ih}" y2="${il}" stroke="${colors.ib}" stroke-width="3" stroke-linecap="round"/>`
    }
  }
  return out
}
