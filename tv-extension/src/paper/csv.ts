import { tradePoints, type PaperState } from "./model.ts"

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function table<T>(rows: T[], cols: [string, (r: T) => unknown][]) {
  return [cols.map((c) => c[0]).join(","), ...rows.map((r) => cols.map(([, f]) => cell(f(r))).join(","))].join("\r\n") + "\r\n"
}

export const tradesCsv = (st: PaperState) => table(st.trades, [
  ["id", (t) => t.id], ["date", (t) => t.date], ["entry_time", (t) => t.entryAt], ["exit_time", (t) => t.exitAt],
  ["instrument", (t) => t.label], ["chart_symbol", (t) => t.symbol], ["contract", (t) => t.contract], ["direction", (t) => t.direction],
  ["lots", (t) => t.lots], ["qty", (t) => t.qty], ["entry_price", (t) => t.entry], ["exit_price", (t) => t.exit],
  ["entry_chart", (t) => t.entryUnder], ["exit_chart", (t) => t.exitUnder], ["points", (t) => t.points],
  ["gross", (t) => t.gross], ["charges", (t) => t.charges], ["net", (t) => t.net], ["exit_reason", (t) => t.reason],
  ["setup", (t) => t.setup], ["rating", (t) => t.rating || ""], ["mistake", (t) => t.mistake], ["tags", (t) => t.tags], ["note", (t) => t.note],
  ["price_points", tradePoints], ["auto", (t) => (t.auto ? "yes" : "no")],
])

export const ordersCsv = (st: PaperState) => table(st.fills, [
  ["id", (f) => f.id], ["date", (f) => f.date], ["time", (f) => f.at], ["instrument", (f) => f.label], ["side", (f) => f.side],
  ["qty", (f) => f.qty], ["price", (f) => f.price], ["charges", (f) => f.charges], ["reason", (f) => f.reason],
])

export const fundsCsv = (st: PaperState) => table(st.ledger, [
  ["id", (l) => l.id], ["time", (l) => l.at], ["kind", (l) => l.kind], ["amount", (l) => l.amount], ["balance", (l) => l.balance], ["note", (l) => l.note],
])
