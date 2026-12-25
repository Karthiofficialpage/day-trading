/**
 * Paper trading on TradingView: the account, the orders and the trade journal, all kept in the
 * extension's own storage (chrome.storage.local) and exported to CSV on demand.
 *
 * Prices come from the TradingView chart (the last candle of each chart on screen, so bar replay works
 * too). On an index chart (NIFTY, BANKNIFTY ...) you buy the ATM option the way the Strategy Lab models
 * it (engine/nselab/conf/instruments.yaml: premium ₹100 that moves `delta` per index point); on a real
 * option, future or stock chart you trade at the chart's own price. Charges are Zerodha's
 * (engine/nselab/conf/charges.yaml).
 */

export type Segment = "options" | "futures" | "equity"

/** One chart's latest candle, sent by the overlay (page world). */
export type Quote = {
  symbol: string; name: string; description: string; type: string; tz: string; res: string
  t: number; o: number; h: number; l: number; c: number; active: boolean
}

export type Contract =
  | { kind: "model"; underlying: string; strike: number; right: "CE" | "PE"; entryIndex: number; premium0: number; delta: number }
  | { kind: "real"; symbol: string; segment: Segment }

export type Position = {
  id: string
  label: string
  root: string
  contract: Contract
  side: "BUY" | "SELL"
  lots: number
  lotSize: number
  qty: number
  entry: number         // price paid (premium for options)
  entryUnder: number    // the chart price at entry (the index for a modelled option)
  openedAt: string      // exchange time, YYYY-MM-DD HH:MM:SS
  date: string
  barT: number          // the candle it was opened on (UTC seconds)
  entryCharges: number
  sl: number | null     // levels on the chart (the index for a modelled option)
  target: number | null
  last: number          // latest contract price
  lastUnder: number     // latest chart price
  setup: string
  auto?: boolean        // opened by the imbalance auto trader (paper/auto.ts)
}

export type Trade = {
  id: string
  date: string
  entryAt: string
  exitAt: string
  label: string
  symbol: string        // the chart traded on
  contract: string      // OPT (model) | OPT | FUT | EQ
  direction: "LONG" | "SHORT"
  lots: number
  qty: number
  entry: number
  exit: number
  entryUnder: number
  exitUnder: number
  points: number        // chart points in the trade's favour
  gross: number
  charges: number
  net: number
  reason: string        // Manual | Stop loss | Target | Square-off
  setup: string
  rating: number
  mistake: string
  tags: string
  note: string
  auto?: boolean
  sl?: number | null; target?: number | null   // where they stood at the exit (chart levels)
}

export type Fill = { id: string; at: string; date: string; label: string; side: "BUY" | "SELL"; qty: number; price: number; charges: number; reason: string }
export type LedgerRow = { id: string; at: string; kind: "reset" | "deposit" | "withdraw" | "trade"; amount: number; balance: number; note: string }

export type AutoPrefs = {
  on: boolean
  owner: string              // the browser tab it runs in, so two tabs never take the same trade
  symbol: string; res: string   // the chart it was switched on for
  lots: number
  target: "auto" | "level" | "band" | "points" | "none"; targetPts: number
  stop: "candle" | "auto" | "level" | "band" | "points"; stopPts: number
  where: "levels" | "all"       // enter only at the 50 levels, or on every zone
  toZone: boolean; minRoom: number   // an unbroken opposite zone ahead is the target; no entry closer to it than this
  retest: boolean               // also enter when price comes back to a standing zone and turns away again
  retested: string[]            // zones that have had their one retest entry today
  used: string[]                // levels already traded ("26000|1"), free again once price reaches another level
  opposite: "exit" | "reverse" | "ignore"
  trendOnly: boolean
  seen: number; acted: number   // the last closed candle seen, and the last one acted on (UTC seconds)
}

export type Prefs = {
  auto: AutoPrefs
  lines: boolean             // entry, stop, target and exit drawn on the chart
  lotSizes: Record<string, number>
  premium: number            // modelled ATM premium at entry
  delta: number              // ... and how much it moves per index point
  shortMarginPerLot: number  // margin blocked by a sold option, per lot (approximate)
  futMarginPct: number
  squareOff: boolean         // close intraday positions at 15:20
  autoCsv: boolean           // rewrite Downloads/NSE Lab paper/*.csv after every trade
  x: number | null; y: number | null
  min: boolean
  tab: "trade" | "journal" | "stats" | "funds"
}

export type PaperState = {
  v: 1
  capital: number
  cash: number
  seq: number
  ledger: LedgerRow[]
  fills: Fill[]
  positions: Position[]
  trades: Trade[]
  prefs: Prefs
}

export const PAPER_KEY = "nselab-paper"
export const DEFAULT_CAPITAL = 100000

export const DEFAULT_LOTS: Record<string, number> = {
  NIFTY: 65, BANKNIFTY: 30, FINNIFTY: 60, MIDCPNIFTY: 120, NIFTYNXT50: 25, SENSEX: 20, BANKEX: 30,
}
const STRIKE_STEP: Record<string, number> = { NIFTY: 50, BANKNIFTY: 100, FINNIFTY: 50, MIDCPNIFTY: 25, NIFTYNXT50: 100, SENSEX: 100, BANKEX: 100 }

export function fresh(capital = DEFAULT_CAPITAL, prefs?: Prefs): PaperState {
  const at = new Date().toISOString().slice(0, 19).replace("T", " ")
  return {
    v: 1, capital, cash: capital, seq: 1,
    ledger: [{ id: "L1", at, kind: "reset", amount: capital, balance: capital, note: "Account opened" }],
    fills: [], positions: [], trades: [],
    prefs: prefs ?? {
      auto: { on: false, owner: "", symbol: "", res: "", lots: 1, target: "auto", targetPts: 50, stop: "candle", stopPts: 15, where: "levels", toZone: true, minRoom: 10, retest: true, retested: [], used: [], opposite: "exit", trendOnly: false, seen: 0, acted: 0 },
      lines: true,
      lotSizes: {}, premium: 100, delta: 0.5, shortMarginPerLot: 120000, futMarginPct: 12,
      squareOff: true, autoCsv: false, x: null, y: null, min: false, tab: "trade",
    },
  }
}

/** Rules saved before entries were tied to the levels: the stop moves to the signal candle too (user, 25 Dec 2026). */
export const upgradeRules = <T extends { where?: unknown; stop?: unknown }>(r: T | undefined): Partial<T> => (!r ? {} : r.where ? r : { ...r, stop: "candle" })

export function normalise(v: unknown): PaperState {
  const s = v as PaperState | undefined
  if (!s || s.v !== 1) return fresh()
  const f = fresh()
  return { ...f, ...s, prefs: { ...f.prefs, ...(s.prefs ?? {}), auto: { ...f.prefs.auto, ...upgradeRules(s.prefs?.auto) } } }
}

// ---------- charges (engine/nselab/broker/charges.py, conf/charges.yaml) ----------
type Rate = number | [string, number][]
const SCHEDULE: Record<Segment, { pct?: number; cap?: number; flat?: number; sttBuy?: Rate; sttSell: Rate; txn: number; stampBuy: number }> = {
  options: { flat: 20, sttSell: [["2024-10-01", 0.1], ["2026-04-01", 0.15]], txn: 0.03503, stampBuy: 0.003 },
  futures: { pct: 0.03, cap: 20, sttSell: [["2024-10-01", 0.02], ["2026-04-01", 0.05]], txn: 0.00173, stampBuy: 0.002 },
  equity: { pct: 0.03, cap: 20, sttSell: 0.025, txn: 0.00297, stampBuy: 0.003 },   // intraday (MIS)
}
const rate = (r: Rate | undefined, day: string) => {
  if (r == null) return 0
  if (typeof r === "number") return r
  let cur = 0
  for (const [from, v] of r) if (day >= from) cur = v
  return cur
}
const halfUp = (x: number) => (x ? Math.floor(x + 0.5) : 0)

export function charges(segment: Segment, side: "BUY" | "SELL", qty: number, price: number, day: string) {
  const r = SCHEDULE[segment]
  const turnover = qty * price
  let brokerage = r.cap ? Math.min((turnover * (r.pct ?? 0)) / 100, r.cap) : 0
  if (r.flat) brokerage = r.flat
  const stt = halfUp((turnover * rate(side === "BUY" ? r.sttBuy : r.sttSell, day)) / 100)
  const txn = (turnover * r.txn) / 100
  const sebi = (turnover * 10) / 1e7
  const stamp = side === "BUY" ? halfUp((turnover * r.stampBuy) / 100) : 0
  const gst = ((brokerage + txn + sebi) * 18) / 100
  return round2(brokerage + stt + txn + sebi + stamp + gst)
}

export const round2 = (x: number) => Math.round(x * 100) / 100
const tick = (x: number) => Math.max(0.05, Math.round(x * 20) / 20)

// ---------- what is on the chart ----------
export type Instrument = { kind: "index" | Segment; root: string; label: string; symbol: string }

const OPT_RE = /^([A-Z&-]+?)(\d{2})(\d{2})(\d{2})([CP])(\d+(?:\.\d+)?)$/
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function classify(q: Quote): Instrument {
  const s = q.symbol.replace(/^.*:/, "").toUpperCase()
  const m = OPT_RE.exec(s)
  if (m) {
    const [, root, , mm, dd, cp, strike] = m
    return { kind: "options", root, symbol: q.symbol, label: `${root} ${dd} ${MONTHS[Number(mm) - 1] ?? mm} ${strike} ${cp === "C" ? "CE" : "PE"}` }
  }
  if (/\d!$/.test(s) || /FUT$/.test(s) || q.type === "futures") {
    const root = s.replace(/\d!$/, "").replace(/\d{2}[A-Z]{3}FUT$/, "").replace(/FUT$/, "")
    return { kind: "futures", root, symbol: q.symbol, label: `${root} FUT` }
  }
  if (q.type === "index" || s === "CNXNIFTY") {
    const root = s === "CNXNIFTY" || s === "NIFTY50" ? "NIFTY" : s
    return { kind: "index", root, symbol: q.symbol, label: q.description || root }
  }
  return { kind: "equity", root: s, symbol: q.symbol, label: s }
}

export const lotSizeFor = (st: PaperState, root: string, kind: Instrument["kind"]) =>
  st.prefs.lotSizes[root] ?? (kind === "equity" ? 1 : DEFAULT_LOTS[root] ?? 1)

export const strikeFor = (root: string, price: number) => {
  const step = STRIKE_STEP[root] ?? 50
  return Math.round(price / step) * step
}

// ---------- time ----------
const fmtCache = new Map<string, Intl.DateTimeFormat>()
export function fmtTime(t: number, tz: string) {
  let f = fmtCache.get(tz)
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    } catch {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    }
    fmtCache.set(tz, f)
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

export function resSeconds(res: string) {
  const m = /^(\d*)([SDWM]?)$/i.exec(res)
  if (!m) return 60
  const n = Number(m[1] || 1)
  const u = m[2].toUpperCase()
  return u === "S" ? n : u === "D" ? n * 86400 : u === "W" ? n * 604800 : u === "M" ? n * 2592000 : n * 60
}

/** The time of a quote: now when the chart is live, the candle's time in bar replay or on old data. */
export function quoteTime(q: Quote, now = Date.now() / 1000) {
  const live = now - q.t < resSeconds(q.res) + 120
  return fmtTime(live ? now : q.t, q.tz || "Asia/Kolkata")
}

// ---------- prices ----------
/** The price of a position's contract when its chart is at `under`. */
export function contractPrice(p: Position, under: number) {
  const c = p.contract
  if (c.kind === "real") return under
  return tick(c.premium0 + c.delta * (under - c.entryIndex) * (c.right === "CE" ? 1 : -1))
}

/** +1 when the chart going up is good for the position, -1 when it is bad. */
export const chartDir = (p: Position) =>
  p.contract.kind === "model" ? (p.contract.right === "CE" ? 1 : -1) : p.side === "BUY" ? 1 : -1

export const segmentOf = (p: Position): Segment => (p.contract.kind === "model" ? "options" : p.contract.segment)

export function mtm(p: Position) {
  return round2((p.side === "BUY" ? 1 : -1) * (p.last - p.entry) * p.qty)
}

/**
 * Points earned in the contract's own price (exit − entry for a buy): what Zerodha's average price and LTP
 * show. Before charges, and the same for any number of lots.
 */
export const pricePoints = (gross: number, qty: number) => (qty ? round2(gross / qty) : 0)
export const tradePoints = (t: Trade) => pricePoints(t.gross, t.qty)
/** NIFTY from "NIFTY 25600 PE": what the chart's own points are called. */
export const chartNameOf = (label: string) => label.split(" ")[0]
export const signed = (x: number) => signedPts(x).replace(" pts", "")
/** The chart's full move, and the option's own when its price is modelled from the chart. */
export const bothPts = (label: string, move: number, pts: number, modelled: boolean) =>
  modelled ? `${chartNameOf(label)} ${signed(move)} (option ${signed(pts)})` : signedPts(pts)
export const isModelled = (t: Trade) => t.contract === "OPT (model)"
export const signedPts = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmtInr(Math.abs(x))} pts`

/** Money a position blocks, the way Kite shows it as "used margin". */
export function margin(st: PaperState, p: Position) {
  const seg = segmentOf(p)
  if (seg === "options") return p.side === "BUY" ? p.entry * p.qty : st.prefs.shortMarginPerLot * p.lots
  if (seg === "futures") return (p.entry * p.qty * st.prefs.futMarginPct) / 100
  return (p.entry * p.qty) / 5   // equity MIS: 5x leverage
}

export function funds(st: PaperState) {
  const used = st.positions.reduce((a, p) => a + margin(st, p), 0)
  const open = st.positions.reduce((a, p) => a + mtm(p), 0)
  return { cash: round2(st.cash), used: round2(used), available: round2(st.cash - used), mtm: round2(open) }
}

// ---------- orders ----------
const id = (st: PaperState, p: string) => `${p}${st.seq++}`

export type Ticket = { inst: Instrument; quote: Quote; action: "BUY" | "SELL" | "CE" | "PE"; lots: number; slPts: number | null; tgtPts: number | null; setup: string }

/** Opens a position, or says why not. Each order is its own position (and later its own journal entry). */
export function open(st: PaperState, t: Ticket): string | null {
  const { inst, quote: q } = t
  if (!(t.lots >= 1)) return "Lots must be 1 or more"
  const lotSize = lotSizeFor(st, inst.root, inst.kind)
  const qty = Math.round(t.lots) * lotSize
  const at = quoteTime(q)
  const date = at.slice(0, 10)
  let contract: Contract, side: "BUY" | "SELL", price: number, label: string
  if (inst.kind === "index") {
    if (t.action !== "CE" && t.action !== "PE") return "On an index chart you buy a CE or a PE"
    const strike = strikeFor(inst.root, q.c)
    contract = { kind: "model", underlying: inst.symbol, strike, right: t.action, entryIndex: q.c, premium0: st.prefs.premium, delta: st.prefs.delta }
    side = "BUY"
    price = st.prefs.premium
    label = `${inst.root} ${strike} ${t.action}`
  } else {
    if (t.action !== "BUY" && t.action !== "SELL") return "Choose Buy or Sell"
    contract = { kind: "real", symbol: inst.symbol, segment: inst.kind }
    side = t.action
    price = q.c
    label = inst.label
  }
  const p: Position = {
    id: "", label, root: inst.root, contract, side, lots: Math.round(t.lots), lotSize, qty, entry: price, entryUnder: q.c,
    openedAt: at, date, barT: q.t, entryCharges: 0, sl: null, target: null, last: price, lastUnder: q.c, setup: t.setup.trim(),
  }
  const dir = chartDir(p)
  if (t.slPts && t.slPts > 0) p.sl = round2(q.c - dir * t.slPts)
  if (t.tgtPts && t.tgtPts > 0) p.target = round2(q.c + dir * t.tgtPts)
  const ch = charges(segmentOf(p), side, qty, price, date)
  const need = margin(st, p) + ch
  const { available } = funds(st)
  if (need > available) return `Not enough funds: needs ₹${fmtInr(need)}, available ₹${fmtInr(available)}`
  p.id = id(st, "P")
  p.entryCharges = ch
  st.positions.push(p)
  st.fills.push({ id: id(st, "O"), at, date, label, side, qty, price, charges: ch, reason: "Entry" })
  return null
}

/** Closes a position at the chart price `under` (and the time `at`). */
export function close(st: PaperState, posId: string, under: number, at: string, reason: string): Trade | null {
  const i = st.positions.findIndex((p) => p.id === posId)
  if (i < 0) return null
  const p = st.positions[i]
  const exit = contractPrice(p, under)
  const exitSide = p.side === "BUY" ? "SELL" : "BUY"
  const date = at.slice(0, 10)
  const ch = charges(segmentOf(p), exitSide, p.qty, exit, date)
  const gross = round2((p.side === "BUY" ? 1 : -1) * (exit - p.entry) * p.qty)
  const allCharges = round2(p.entryCharges + ch)
  const net = round2(gross - allCharges)
  const t: Trade = {
    id: id(st, "T"), date: p.date, entryAt: p.openedAt, exitAt: at, label: p.label,
    symbol: p.contract.kind === "model" ? p.contract.underlying : p.contract.symbol,
    contract: p.contract.kind === "model" ? "OPT (model)" : { options: "OPT", futures: "FUT", equity: "EQ" }[p.contract.segment],
    direction: chartDir(p) > 0 ? "LONG" : "SHORT",
    lots: p.lots, qty: p.qty, entry: p.entry, exit, entryUnder: p.entryUnder, exitUnder: under,
    points: round2(chartDir(p) * (under - p.entryUnder)), gross, charges: allCharges, net, reason,
    setup: p.setup, rating: 0, mistake: "", tags: "", note: "", auto: p.auto, sl: p.sl, target: p.target,
  }
  st.positions.splice(i, 1)
  st.trades.push(t)
  st.fills.push({ id: id(st, "O"), at, date, label: p.label, side: exitSide, qty: p.qty, price: exit, charges: ch, reason })
  st.cash = round2(st.cash + net)
  st.ledger.push({ id: id(st, "L"), at, kind: "trade", amount: net, balance: st.cash, note: `${p.label} ${t.direction} ${reason}` })
  return t
}

/**
 * A new candle or tick: marks positions on that chart to market, then fires stops, targets and the
 * 15:20 square-off. Returns the trades it closed.
 */
export function onQuote(st: PaperState, q: Quote, now = Date.now() / 1000): Trade[] {
  const closed: Trade[] = []
  const at = quoteTime(q, now)
  const date = at.slice(0, 10)
  const nse = (q.tz || "Asia/Kolkata") === "Asia/Kolkata"
  for (const p of [...st.positions]) {
    const sym = p.contract.kind === "model" ? p.contract.underlying : p.contract.symbol
    if (sym !== q.symbol) continue
    // a later day (replay jumped, or yesterday's position never squared off): close at the last price
    if (st.prefs.squareOff && date > p.date) {
      const t = close(st, p.id, p.lastUnder, `${p.date} 15:20:00`, "Square-off")
      if (t) closed.push(t)
      continue
    }
    const dir = chartDir(p)
    const newer = q.t > p.barT
    const lo = newer ? q.l : q.c, hi = newer ? q.h : q.c
    const worst = dir > 0 ? lo : hi, best = dir > 0 ? hi : lo
    let fill: number | null = null, reason = ""
    if (p.sl != null && dir * (worst - p.sl) <= 0) {
      // filled at the stop, or at the open when the candle opened through it
      fill = newer && dir * (q.o - p.sl) < 0 ? q.o : newer ? p.sl : q.c
      reason = "Stop loss"
    } else if (p.target != null && dir * (best - p.target) >= 0) {
      fill = newer && dir * (q.o - p.target) > 0 ? q.o : newer ? p.target : q.c
      reason = "Target"
    } else if (st.prefs.squareOff && nse && at.slice(11, 16) >= "15:20") {
      fill = q.c
      reason = "Square-off"
    }
    if (fill != null) {
      const t = close(st, p.id, fill, at, reason)
      if (t) closed.push(t)
    } else {
      p.lastUnder = q.c
      p.last = contractPrice(p, q.c)
    }
  }
  return closed
}

export function moveFunds(st: PaperState, kind: "deposit" | "withdraw", amount: number) {
  if (!(amount > 0)) return "Enter an amount"
  if (kind === "withdraw" && amount > funds(st).available) return "You can withdraw only the available funds"
  st.cash = round2(st.cash + (kind === "deposit" ? amount : -amount))
  if (kind === "deposit") st.capital = round2(st.capital + amount)
  else st.capital = round2(st.capital - amount)
  const at = new Date().toISOString().slice(0, 19).replace("T", " ")
  st.ledger.push({ id: id(st, "L"), at, kind, amount: kind === "deposit" ? amount : -amount, balance: st.cash, note: kind === "deposit" ? "Added funds" : "Withdrew funds" })
  return null
}

// ---------- stats ----------
export function stats(trades: Trade[]) {
  const wins = trades.filter((t) => t.net > 0), losses = trades.filter((t) => t.net <= 0)
  const sum = (a: Trade[]) => round2(a.reduce((x, t) => x + t.net, 0))
  let peak = 0, eq = 0, dd = 0
  for (const t of trades) {
    eq += t.net
    peak = Math.max(peak, eq)
    dd = Math.min(dd, eq - peak)
  }
  const grossWin = sum(wins), grossLoss = -sum(losses)
  const group = (key: (t: Trade) => string) => {
    const m = new Map<string, { key: string; trades: number; wins: number; net: number; pts: number }>()
    for (const t of trades) {
      const k = key(t)
      const g = m.get(k) ?? { key: k, trades: 0, wins: 0, net: 0, pts: 0 }
      g.trades++
      if (t.net > 0) g.wins++
      g.net = round2(g.net + t.net)
      g.pts = round2(g.pts + tradePoints(t))
      m.set(k, g)
    }
    return [...m.values()]
  }
  return {
    trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    net: sum(trades), charges: round2(trades.reduce((x, t) => x + t.charges, 0)),
    points: round2(trades.reduce((x, t) => x + t.points, 0)),
    pricePoints: round2(trades.reduce((x, t) => x + tradePoints(t), 0)),
    avgWin: wins.length ? round2(grossWin / wins.length) : 0,
    avgLoss: losses.length ? round2(-grossLoss / losses.length) : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    best: trades.length ? Math.max(...trades.map((t) => t.net)) : 0,
    worst: trades.length ? Math.min(...trades.map((t) => t.net)) : 0,
    maxDrawdown: round2(dd),
    bySetup: group((t) => t.setup || "—").sort((a, b) => b.trades - a.trades),
    byDay: group((t) => t.date).sort((a, b) => (a.key < b.key ? 1 : -1)),
    byMistake: group((t) => t.mistake || "None").sort((a, b) => b.trades - a.trades),
  }
}

export const fmtInr = (x: number, dp = 2) =>
  x.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp })
