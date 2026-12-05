import type { DailyRow } from "@/lib/api"
import { isoDate, parseDate } from "@/lib/format"

export type DayStat = { date: string; net: number; gross: number; charges: number; trades: number; wins: number; byS: Record<string, number> }

/** Apply the session filter ("all" or "S1", "S2", ...) to the engine's daily rows. */
export function filterDaily(rows: DailyRow[], session: string): DayStat[] {
  return rows.map((r) => {
    const byS: Record<string, number> = {}
    for (const k of Object.keys(r)) if (k.startsWith("net_")) byS[k.slice(4)] = Number(r[k]) || 0
    if (session === "all") return { date: r.date, net: r.net, gross: r.gross, charges: r.charges, trades: r.trades, wins: r.wins, byS }
    const net = Number(r[`net_${session}`]) || 0
    const ch = Number(r[`charges_${session}`]) || 0
    return { date: r.date, net, gross: net + ch, charges: ch, trades: Number(r[`trades_${session}`]) || 0, wins: Number(r[`wins_${session}`]) || 0, byS }
  })
}

export const sessionKeys = (rows: DailyRow[]) =>
  Array.from(new Set(rows.flatMap((r) => Object.keys(r).filter((k) => k.startsWith("net_")).map((k) => k.slice(4))))).sort()

export function mondayOf(d: string) {
  const x = parseDate(d)
  const wd = (x.getDay() + 6) % 7
  x.setDate(x.getDate() - wd)
  return isoDate(x)
}

export function addDays(d: string, n: number) {
  const x = parseDate(d)
  x.setDate(x.getDate() + n)
  return isoDate(x)
}

export function addMonths(d: string, n: number) {
  const x = parseDate(d)
  return isoDate(new Date(x.getFullYear(), x.getMonth() + n, 1))
}

export type Agg = { net: number; gross: number; charges: number; trades: number; wins: number; days: number; green: number; red: number; best: number | null; worst: number | null }

export function aggregate(days: DayStat[]): Agg {
  const a: Agg = { net: 0, gross: 0, charges: 0, trades: 0, wins: 0, days: 0, green: 0, red: 0, best: null, worst: null }
  for (const d of days) {
    a.net += d.net
    a.gross += d.gross
    a.charges += d.charges
    a.trades += d.trades
    a.wins += d.wins
    a.days += 1
    if (d.net > 0) a.green++
    if (d.net < 0) a.red++
    a.best = a.best == null ? d.net : Math.max(a.best, d.net)
    a.worst = a.worst == null ? d.net : Math.min(a.worst, d.net)
  }
  return a
}

/** Cumulative equity + drawdown from filtered daily nets. */
export function equityCurve(days: DayStat[], capital: number) {
  let eq = capital
  let peak = capital
  return days.map((d) => {
    eq += d.net
    peak = Math.max(peak, eq)
    return { date: d.date, equity: Math.round(eq * 100) / 100, drawdown: Math.round((eq - peak) * 100) / 100 }
  })
}

/** Background for a heatmap cell, scaled by |net| relative to the largest day. */
export function heat(net: number, max: number) {
  if (!net) return undefined
  const a = Math.min(1, Math.abs(net) / (max || 1))
  const pctv = Math.round(15 + a * 60)
  return `color-mix(in oklch, var(${net > 0 ? "--profit" : "--loss"}) ${pctv}%, transparent)`
}
