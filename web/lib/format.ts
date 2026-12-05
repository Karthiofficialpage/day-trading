const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 })
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 })
const num2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const int = new Intl.NumberFormat("en-IN")

/** ₹1,00,000.00 */
export const inr = (v: number | null | undefined, digits: 0 | 2 = 2) =>
  v == null || Number.isNaN(v) ? "—" : (digits === 0 ? inr0 : inr2).format(v)

/** +₹1,250.00 / -₹980.00 */
export const signedInr = (v: number | null | undefined, digits: 0 | 2 = 2) =>
  v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "-" : ""}${inr(Math.abs(v), digits)}`

/** compact: ₹1.2L, ₹3.4Cr, ₹12.5K */
export function inrShort(v: number | null | undefined) {
  if (v == null) return "—"
  const a = Math.abs(v)
  const s = v < 0 ? "-" : ""
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}K`
  return `${s}₹${a.toFixed(0)}`
}

export const price = (v: number | null | undefined) => (v == null ? "—" : num2.format(v))
export const integer = (v: number | null | undefined) => (v == null ? "—" : int.format(v))
export const pct = (v: number | null | undefined, signed = true) =>
  v == null ? "—" : `${signed && v > 0 ? "+" : ""}${v.toFixed(2)}%`

/** text colour class for a P&L number */
export const pnlClass = (v: number | null | undefined) =>
  v == null || v === 0 ? "text-muted-foreground" : v > 0 ? "text-profit" : "text-loss"

/** chart time (IST wall clock encoded as UTC epoch seconds) -> "09:15" */
export const hhmm = (t: number) => {
  const d = new Date(t * 1000)
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
}

export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export const parseDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number)
  return new Date(y, m - 1, d)
}

export const fmtDate = (s: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  parseDate(s).toLocaleDateString("en-IN", opts)
