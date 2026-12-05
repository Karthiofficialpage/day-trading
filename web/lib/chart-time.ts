/** Engine timestamps are naive IST ("2026-12-03T09:20:00"); charts use IST wall clock as UTC epoch seconds. */
export const isoToChart = (s: string) => Math.floor(Date.parse(s.slice(0, 19) + "Z") / 1000)

export const TF_MIN: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "10m": 10, "15m": 15, "30m": 30, "1h": 60 }

/** Start of the timeframe bucket (anchored at 09:15) containing chart time t. */
export function bucket(t: number, tf: string) {
  const n = TF_MIN[tf] ?? 1
  const m = Math.floor((t % 86400) / 60) - 555
  return t - (((m % n) + n) % n) * 60
}
