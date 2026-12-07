export const ENGINE = process.env.NEXT_PUBLIC_ENGINE_URL || "http://localhost:8765"
export const ENGINE_WS = ENGINE.replace(/^http/, "ws")

export class ApiError extends Error {}

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init || {}
  let res: Response
  try {
    res = await fetch(`${ENGINE}${path}`, {
      ...rest,
      headers: json !== undefined ? { "content-type": "application/json", ...(rest.headers || {}) } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      cache: "no-store",
    })
  } catch {
    throw new ApiError(`Engine not reachable at ${ENGINE}. Start it with the start script.`)
  }
  if (!res.ok) {
    let msg = res.statusText
    try {
      const b = await res.json()
      msg = typeof b.detail === "string" ? b.detail : JSON.stringify(b.detail ?? b)
    } catch {}
    throw new ApiError(msg)
  }
  return res.json() as Promise<T>
}

export async function waitJob<T = unknown>(id: string, onProgress?: (j: Job) => void): Promise<T> {
  for (;;) {
    const j = await api<Job>(`/jobs/${id}`)
    onProgress?.(j)
    if (j.status === "done") return j.result as T
    if (j.status === "error") throw new ApiError(j.error || "job failed")
    await new Promise((r) => setTimeout(r, 600))
  }
}

// ---------- types ----------
export type Job = {
  id: string; kind: string; label: string; status: "queued" | "running" | "done" | "error"
  progress: number; message: string; result: unknown; error: string | null; created: string
}

export type Instrument = {
  symbol: string; name: string; display: string; kind: "index" | "equity"; lot_size: number
  margin_pct: number; tick: number; has_data: boolean; sources: string[]; synthetic: boolean
  contract?: "FUT" | "UNITS" | "OPT"; premium?: number; point_value?: number
}

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume?: number }
export type LinePoint = { time: number; value: number }

export type Marker = {
  time: number; position: "aboveBar" | "belowBar"; shape: "arrowUp" | "arrowDown" | "circle"
  kind: "entry" | "exit"; text: string; price: number; win?: boolean
}

export type Param = { name: string; default: number | string | boolean; label: string; min?: number; max?: number; step?: number; options?: string[]
  group?: string | null; labels?: Record<string, string> | null; hint?: string | null }
export type StrategyInfo = { key: string; name: string; description: string; default_timeframe: string; params: Param[] }

export type Summary = {
  capital: number; trades: number; wins?: number; losses?: number; win_rate: number | null
  gross: number; charges: number; net: number; ending_capital: number; return_pct: number
  avg_win?: number; avg_loss?: number; largest_win?: number; largest_loss?: number
  profit_factor: number | null; expectancy?: number; max_drawdown: number; max_drawdown_pct: number
  max_consecutive_losses?: number; avg_trade_minutes?: number; trading_days?: number
  green_days?: number; red_days?: number; best_day?: number | null; worst_day?: number | null
  sharpe?: number | null; charges_pct_of_gross?: number | null
  predictions?: Record<"all" | "entered" | "skipped", { right: number; wrong: number; open: number; pending: number; total: number; accuracy: number | null; points: number; avg_mfe: number | null; avg_mae: number | null }> | null
  skipped_signals?: Record<string, number>; days?: number; first_day?: string; last_day?: string
}

export type RunListItem = {
  id: string; created: string; name: string; strategy: string; strategy_key: string; symbols: string[]
  start: string; end: string; timeframe: string; sessions: string; capital: number; summary: Summary
  synthetic: boolean; source: string
}

export type Group = { key: string; trades: number; net: number; gross: number; charges: number; win_rate: number; profit_factor: number | null; avg: number }

export type RunDetail = {
  id: string; created: string
  config: { symbols: string[]; strategy: string; params: Record<string, unknown>; timeframe: string; start: string; end: string
    sessions: string; capital: number; sizing?: string; sizing_value?: number; product?: string; name?: string }
  strategy: StrategyInfo & { params: Record<string, unknown> }
  summary: Summary
  groups: Record<string, Group[]>
  data_sources?: Record<string, string[]>
  synthetic_symbols?: string[]
  source?: string
}

export type DailyRow = {
  date: string; net: number; gross: number; charges: number; trades: number; wins: number
  start_equity: number; end_equity: number; low_equity: number; high_equity: number
  [k: string]: number | string
}

export type TradeRow = {
  symbol: string; direction: "LONG" | "SHORT"; qty: number; entry_ts: string; entry_price: number
  exit_ts: string; exit_price: number; gross: number; charges: number; net: number; exit_reason: string
  session?: string; session_label?: string; strategy?: string; planned_risk?: number
  option?: string; premium_in?: number; premium_out?: number // options contract
}

export type DayDetail = {
  date: string; symbol: string; symbols: string[]; timeframe: string; sessions: string
  bars: Bar[]; overlays: Record<string, LinePoint[]>; trades: TradeRow[]; markers: Marker[]
  pnl_curve: LinePoint[]; is_trading_day: boolean; holiday: string | null
}

export type Order = {
  id: string; symbol: string; side: "BUY" | "SELL"; qty: number; order_type: string; product: string
  price: number | null; trigger: number | null; status: string; filled_qty: number; avg_price: number
  placed_at: string; updated_at: string | null; tag: string; reason: string; oco: string | null
  option?: string | null; premium?: number | null; option_side?: "BUY" | "SELL" | null // options contract
}

export type Position = {
  symbol: string; display: string; product: string; qty: number; lots: number | null; avg_price: number; ltp: number
  realized: number; unrealized: number; pnl: number; charges: number; buy_qty: number; sell_qty: number
  buy_avg: number; sell_avg: number
  option?: string; premium_avg?: number; premium_ltp?: number // options contract
}

export type Funds = {
  opening_balance: number; realized_pnl: number; unrealized_pnl: number
  charges: { brokerage: number; stt: number; txn: number; sebi: number; stamp: number; gst: number; total: number }
  used_margin: number; blocked_margin: number; available_margin: number; net_pnl: number; equity: number
}

export type Quote = { ltp: number; prev_close: number; change: number; change_pct: number; open: number | null; high: number | null; low: number | null }

export type Tick = {
  type: "tick"; date: string; clock: string; minute: number; finished: boolean; playing: boolean; speed: number
  bars: Record<string, Bar>; quotes: Record<string, Quote>
  events: ({ kind: "order" | "fill" | "trade" | "strategy" | "practice" } & Record<string, unknown>)[]
  orders: Order[]; positions: Position[]; funds: Funds; trades: TradeRow[]
  auto?: Record<string, unknown> | null
  /** Playing backwards, and the earliest minute the replay can go back to. */
  reversing?: boolean; earliest?: number
  /** Minutes per replay bar: 1, or 5 on a day we only have TradingView 5-minute bars for. */
  bar_minutes?: number
  /** A practice-account day (hand trading, saved to the practice database). */
  practice?: { day_id: number; date: string; cash_before: number } | null
  contract?: Record<string, { lot_size: number; margin_pct: number; kind: "index" | "equity"; display: string; contract: "FUT" | "UNITS" | "OPT"; point_value?: number; premium?: number }>
}

// ---------- practice account ----------
export type PracticeAccount = { capital: number; cash: number; created_at: string }
export type PracticeDay = {
  id: number; date: string; contract: string; started_at: string; ended_at: string | null; cash_before: number
  cash_after: number | null; realized: number; charges: number; net: number; trades: number; wins: number; note: string
}
export type PracticeTrade = {
  id: number; day_id: number; date: string; symbol: string; direction: "LONG" | "SHORT"; qty: number
  entry_ts: string; entry_price: number; exit_ts: string; exit_price: number; points: number
  gross: number; charges: number; net: number; exit_reason: string; option: string | null
  setup: string; note: string; tags: string; rating: number; mistake: string
}
export type PracticeStats = {
  trades: number; wins: number; losses: number; win_rate: number | null; net: number; points: number
  avg_win: number | null; avg_loss: number | null; profit_factor: number | null; expectancy: number | null
  best: number | null; worst: number | null; days: number; green_days: number
  by_setup: { setup: string; trades: number; wins: number; net: number }[]
}
export type PracticeSummary = {
  account: PracticeAccount; stats: PracticeStats; days: PracticeDay[]
  live: { day_id: number; date: string; cash_before: number; net_pnl: number; equity: number } | null
}
export type LedgerRow = { id: number; at: string; kind: string; amount: number; cash_after: number; note: string; day_id: number | null }
