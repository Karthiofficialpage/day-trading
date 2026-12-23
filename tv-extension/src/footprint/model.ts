/**
 * Buying and selling imbalances from TradingView's Volume footprint.
 *
 * The rule is TradingView's own (and the strategy doc's): the comparison is diagonal.
 *   Buy imbalance    buy volume in a row  >  ratio x sell volume one row BELOW
 *   Sell imbalance   sell volume in a row >  ratio x buy volume one row ABOVE
 * The bigger side must also beat the minimal volume, and with "Ignore zeros" a pair with a 0 is skipped.
 * One imbalance row is noise; `stacked` (3) or more in a row on the same side make a zone.
 */
export type Level = { price: number; buyVolume: number; sellVolume: number }   // price = bottom of the row
export type Rules = { ratioPct: number; stacked: number; minVolume: number; ignoreZeros: boolean }
export type Row = { price: number; buy: number; sell: number; buyImb: boolean; sellImb: boolean }
export type Stack = { bull: boolean; bottom: number; top: number; rows: number }
export type FpCandle = {
  time: number; live: boolean; open: number; high: number; low: number; close: number
  rowSize: number; rows: Row[]; stacks: Stack[]      // rows from low to high
  buy: number; sell: number; delta: number; cvd: number | null
  poc: number | null; vah: number | null; val: number | null
}
export type Zone = Stack & { time: number; live: boolean; brokenAt: number | null }
export type Verdict = "buy" | "sell" | "both" | "none"

export const RULES: Rules = { ratioPct: 300, stacked: 3, minVolume: 0, ignoreZeros: false }

/** Rows from low to high with their imbalances. A price inside the candle with no row traded nothing: 0. */
export function buildRows(levels: Level[], rowSize: number, r: Rules): Row[] {
  if (!levels.length || !(rowSize > 0)) return []
  const base = Math.min(...levels.map((l) => l.price))
  const rows: Row[] = []
  for (const l of levels) {
    const k = Math.round((l.price - base) / rowSize)
    rows[k] = { price: l.price, buy: l.buyVolume || 0, sell: l.sellVolume || 0, buyImb: false, sellImb: false }
  }
  for (let k = 0; k < rows.length; k++) rows[k] ??= { price: base + k * rowSize, buy: 0, sell: 0, buyImb: false, sellImb: false }
  const beats = (a: number, b: number) =>
    !(r.ignoreZeros && (a === 0 || b === 0)) && a > (r.ratioPct / 100) * b && a > r.minVolume
  for (let k = 0; k < rows.length; k++) {
    if (k > 0) rows[k].buyImb = beats(rows[k].buy, rows[k - 1].sell)
    if (k < rows.length - 1) rows[k].sellImb = beats(rows[k].sell, rows[k + 1].buy)
  }
  return rows
}

export function findStacks(rows: Row[], rowSize: number, stacked: number): Stack[] {
  const need = Math.max(2, stacked)
  const out: Stack[] = []
  for (const side of ["buyImb", "sellImb"] as const) {
    let from = -1
    for (let k = 0; k <= rows.length; k++) {
      if (rows[k]?.[side]) {
        if (from < 0) from = k
      } else if (from >= 0) {
        if (k - from >= need) out.push({ bull: side === "buyImb", bottom: rows[from].price, top: rows[k - 1].price + rowSize, rows: k - from })
        from = -1
      }
    }
  }
  return out
}

/** Stacked zones; one is broken when a later CLOSED candle closes through its far side. */
export function findZones(candles: FpCandle[], bars: { time: number; close: number }[], liveTime: number | null): Zone[] {
  return candles.flatMap((c) => c.stacks.map((s) => ({
    ...s, time: c.time, live: c.live,
    brokenAt: bars.find((b) => b.time > c.time && b.time !== liveTime && (s.bull ? b.close < s.bottom : b.close > s.top))?.time ?? null,
  })))
}

export function verdict(c: Pick<FpCandle, "stacks">): Verdict {
  const b = c.stacks.some((s) => s.bull), s = c.stacks.some((x) => !x.bull)
  return b && s ? "both" : b ? "buy" : s ? "sell" : "none"
}

/** What the overlay posts to the panel and the popup, for the chart in front. */
export type Reading = {
  state: "ok" | "off" | "need-footprint" | "loading" | "intraday"
  symbol: string; res: string; date: string
  candle: FpCandle | null
  zones: Zone[]            // still standing, nearest to price first
  rules: Rules
  method: string | null    // how TradingView split buying from selling ("bars" = estimated from small candles)
}

export function footprintCsv(symbol: string, res: string, candles: FpCandle[]) {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  const lines = ["time,symbol,timeframe,closed,row_low,row_high,sell_volume,buy_volume,imbalance,candle_delta,session_cvd,poc"]
  for (const c of candles) {
    const t = new Date(c.time * 1000).toISOString().slice(0, 19).replace("T", " ")
    for (const r of [...c.rows].reverse()) {
      const imb = r.buyImb && r.sellImb ? "both" : r.buyImb ? "buy" : r.sellImb ? "sell" : ""
      lines.push([t, q(symbol), res, c.live ? "no" : "yes", +r.price.toFixed(4), +(r.price + c.rowSize).toFixed(4), r.sell, r.buy, imb, c.delta, c.cvd ?? "", c.poc ?? ""].join(","))
    }
  }
  return lines.join("\r\n") + "\r\n"
}
