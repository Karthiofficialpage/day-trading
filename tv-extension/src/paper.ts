/**
 * The paper trading panel on TradingView. A content script in the extension's own world: it keeps the
 * account in chrome.storage.local and gets prices from the overlay (page world), which posts the last
 * candle of every chart on screen. Drawn inside a shadow root so TradingView's styles can't touch it.
 */
import { autoPosition, autoStep, blocker, planLevels, zoneName, type Signal } from "./paper/auto"
import { fundsCsv, ordersCsv, tradesCsv } from "./paper/csv"
import { guideHtml } from "./paper/guide"
import { tradeLines } from "./paper/lines"
import {
  classify, close, contractPrice, fmtInr, fresh, funds, lotSizeFor, moveFunds, mtm, normalise, onQuote, open,
  PAPER_KEY, chartDir, chartNameOf, isModelled, pricePoints, quoteTime, round2, signedPts, stats, strikeFor, tradePoints,
  type AutoPrefs, type Instrument, type PaperState, type Quote, type Trade,
} from "./paper/model"
import { DEFAULTS, STORAGE_KEY, type Settings } from "./settings"

const HOST_ID = "nselab-paper-host"
document.getElementById(HOST_ID)?.remove()                       // an older copy, before the extension reloaded
document.dispatchEvent(new CustomEvent("nselab-paper-stop"))

const alive = () => !!chrome.runtime?.id
let stopped = false

let st: PaperState = fresh()
let loaded = false
let settings: Settings = DEFAULTS
let visible = DEFAULTS.paper
const quotes = new Map<string, Quote>()
let active: Quote | null = null
let journalFilter: "today" | "all" = "today"
let openTrade: string | null = null
let toast = ""
let toastTimer = 0
let signal: { s: Signal; at: number } | null = null   // the newest signal of the chart in front, or of the auto trader's chart
let autoNote = ""

/** This browser tab, across reloads: the auto trader runs only in the tab it was switched on in. */
const TAB = (() => {
  const k = "nselab-tab"
  try {
    const v = sessionStorage.getItem(k) ?? Math.random().toString(36).slice(2)
    sessionStorage.setItem(k, v)
    return v
  } catch { return Math.random().toString(36).slice(2) }
})()

// ---------- storage ----------
let saving = 0
async function save() {
  if (!alive()) return
  saving++
  try { await chrome.storage.local.set({ [PAPER_KEY]: st }) } finally { setTimeout(() => saving--, 50) }
}

function exportFiles(auto: boolean) {
  if (!alive()) return
  const day = new Date().toISOString().slice(0, 10)
  const files = [["trades", tradesCsv(st)], ["orders", ordersCsv(st)], ["funds", fundsCsv(st)]]
  for (const [name, text] of files) {
    chrome.runtime.sendMessage({
      type: "nselab-download", text, mime: "text/csv",
      filename: auto ? `NSE Lab paper/${name}.csv` : `NSE Lab paper/${name}-${day}.csv`, overwrite: auto,
    })
  }
}

function backup() {
  if (!alive()) return
  const at = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")
  chrome.runtime.sendMessage({ type: "nselab-download", text: JSON.stringify(st, null, 1), mime: "application/json", filename: `NSE Lab paper/backup-${at}.json`, overwrite: false })
}

async function commit(closed: Trade[] = []) {
  await save()
  if (closed.length && st.prefs.autoCsv) exportFiles(true)
  render()
}

function say(msg: string) {
  toast = msg
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast = ""; renderToast() }, 4000)
  renderToast()
}

// ---------- DOM ----------
const host = document.createElement("div")
host.id = HOST_ID
host.style.cssText = "position:fixed;z-index:2147483000;top:0;left:0;width:0;height:0;"
const root = host.attachShadow({ mode: "open" })
root.innerHTML = `<style>${css()}</style><div class="panel" part="panel"></div>`
const panel = root.querySelector<HTMLDivElement>(".panel")!

const mount = () => { if (!host.isConnected) (document.body ?? document.documentElement).appendChild(host) }

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const inr = (x: number, dp = 2) => `${x < 0 ? "−" : ""}₹${fmtInr(Math.abs(x), dp)}`
const pnl = (x: number, dp = 2) => `<span class="${x > 0 ? "up" : x < 0 ? "down" : ""}">${x > 0 ? "+" : ""}${inr(x, dp)}</span>`
const pts = (x: number) => `<span class="pts ${x > 0 ? "up" : x < 0 ? "down" : ""}">${signedPts(x)}</span>`
/** Points of the open positions, and of the day so far (closed today + open), in the contract's own price. */
const openPts = () => round2(st.positions.reduce((a, p) => a + pricePoints(mtm(p), p.qty), 0))
const dayPts = () => round2(st.trades.filter((t) => t.date === today()).reduce((a, t) => a + tradePoints(t), 0) + openPts())
const today = () => (active ? quoteTime(active) : new Date().toISOString()).slice(0, 10)

function inst(): Instrument | null {
  return active ? classify(active) : null
}

let linesSent = ""
/** Hands the trades to the overlay, which draws them on the chart. */
function sendLines(force = false) {
  if (!loaded || !alive()) return
  const trades = tradeLines(st), sig = JSON.stringify(trades)
  if (!force && sig === linesSent) return
  linesSent = sig
  window.postMessage({ source: "nselab-ext", trades }, "*")
}

function render() {
  mount()
  sendLines()
  host.style.display = visible ? "" : "none"
  panel.classList.toggle("dark", document.documentElement.classList.contains("theme-dark"))
  const p = st.prefs
  const x = p.x ?? window.innerWidth - 384, y = p.y ?? 96
  panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, x))}px`
  panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, y))}px`
  if (!loaded) { panel.innerHTML = ""; return }
  const todays = st.trades.filter((t) => t.date === today())
  const dayNet = round2(todays.reduce((a, t) => a + t.net, 0))
  const f = funds(st)
  if (p.min) {
    panel.className = `panel min${panel.classList.contains("dark") ? " dark" : ""}`
    panel.innerHTML = `<header data-drag><b>Paper</b><span data-live="day">${pnl(round2(dayNet + f.mtm), 0)}</span><span data-live="daypts">${pts(dayPts())}</span>
      <span class="muted">${st.prefs.auto.on && st.prefs.auto.owner === TAB ? "Auto · " : ""}${st.positions.length ? `${st.positions.length} open` : ""}</span>
      <button class="icon" data-act="max" title="Open">▢</button></header>`
    return
  }
  panel.className = `panel${panel.classList.contains("dark") ? " dark" : ""}`
  const tabs = (["trade", "journal", "stats", "funds"] as const)
    .map((t) => `<button class="tab${p.tab === t ? " on" : ""}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")
  panel.innerHTML = `
    <header data-drag><b>Paper trading</b><span class="muted">NSE Lab</span>
      <button class="icon" data-act="min" title="Minimise">–</button></header>
    <div class="strip">
      <div><label>Available</label><span data-live="avail">${inr(f.available, 0)}</span></div>
      <div><label>Open P&amp;L</label><span data-live="mtm">${pnl(f.mtm, 0)}</span><span data-live="mtmpts">${pts(openPts())}</span></div>
      <div><label>Today</label><span data-live="day">${pnl(round2(dayNet + f.mtm), 0)}</span><span data-live="daypts">${pts(dayPts())}</span></div>
    </div>
    <nav>${tabs}</nav>
    <div class="body">${p.tab === "trade" ? tradeTab() : p.tab === "journal" ? journalTab() : p.tab === "stats" ? statsTab() : fundsTab()}</div>
    <div class="toast"></div>`
  renderToast()
}

function renderToast() {
  const el = root.querySelector<HTMLDivElement>(".toast")
  if (!el) return
  el.textContent = toast
  el.classList.toggle("on", !!toast)
}

// ---------- trade tab ----------
const ticket = { lots: 1, sl: "", tgt: "", setup: "" }

function tradeTab() {
  const i = inst()
  let quote = `<div class="quote muted">Waiting for the chart…</div>`
  let buttons = ""
  if (i && active) {
    const lot = lotSizeFor(st, i.root, i.kind)
    if (i.kind === "index") {
      const k = strikeFor(i.root, active.c)
      quote = `<div class="quote"><div><b>${esc(i.label)}</b> <span data-live="ltp">${fmtInr(active.c)}</span></div>
        <div class="muted small">ATM ${k} · modelled premium ₹${st.prefs.premium}, Δ ${st.prefs.delta} per point · lot ${lot}</div></div>`
      buttons = `<button class="buy" data-order="CE">Buy ${k} CE</button><button class="sell" data-order="PE">Buy ${k} PE</button>`
    } else {
      quote = `<div class="quote"><div><b>${esc(i.label)}</b> <span data-live="ltp">${fmtInr(active.c)}</span></div>
        <div class="muted small">${{ options: "Option", futures: "Future", equity: "Stock (intraday)" }[i.kind]} · chart price · lot ${lot}</div></div>`
      buttons = `<button class="buy" data-order="BUY">Buy</button><button class="sell" data-order="SELL">Sell</button>`
    }
  }
  const setups = [...new Set(["Opening lines", "BOS", "CHoCH", "Order block", "FVG", "Value area", ...st.trades.map((t) => t.setup).filter(Boolean)])]
  return `
    <section class="card">
      ${quote}
      <div class="grid">
        <label>Lots<input type="number" min="1" step="1" data-t="lots" value="${ticket.lots}"></label>
        <label>Lot size<input type="number" min="1" step="1" data-act="lotsize" value="${i ? lotSizeFor(st, i.root, i.kind) : ""}" ${i ? "" : "disabled"}></label>
        <label>Stop (pts)<input type="number" min="0" step="any" data-t="sl" value="${esc(ticket.sl)}" placeholder="none"></label>
        <label>Target (pts)<input type="number" min="0" step="any" data-t="tgt" value="${esc(ticket.tgt)}" placeholder="none"></label>
      </div>
      <label class="wide">Setup<input list="nselab-setups" data-t="setup" value="${esc(ticket.setup)}" placeholder="Why this trade?"></label>
      <datalist id="nselab-setups">${setups.map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <div class="row2">${buttons}</div>
      <div class="muted small">Stop and target are chart points from the entry price${i?.kind === "index" ? " (index points)" : ""}.</div>
    </section>
    ${autoCard()}
    <h3>Positions <span class="muted">${st.positions.length || ""}</span></h3>
    ${st.positions.length ? st.positions.map(positionRow).join("") : `<div class="empty">No open positions.</div>`}
    ${todaysTrades()}
    ${guideHtml(st.prefs)}`
}

const TARGETS: [AutoPrefs["target"], string][] = [["auto", "Auto (by trend)"], ["level", "Next 50 level"], ["band", "Next level's 15 band"], ["points", "Points"], ["none", "None"]]
const WHERE: [AutoPrefs["where"], string][] = [["levels", "Only at a 50 level"], ["all", "Every zone"]]
const STOPS: [AutoPrefs["stop"], string][] = [["candle", "Signal candle low / high"], ["auto", "Auto (by trend)"], ["level", "Last 50 level"], ["band", "Behind its 15 band"], ["points", "Points"]]
const OPPOSITE: [AutoPrefs["opposite"], string][] = [["exit", "Exit"], ["reverse", "Exit and reverse"], ["ignore", "Keep the trade"]]
const named = (label: string) => label.replace("50 level", `${settings.step} level`).replace("15 band", `${settings.bandPts} band`)

function autoCard() {
  const a = st.prefs.auto
  const on = a.on && a.owner === TAB
  const pick = (k: string, opts: [string, string][], v: string) =>
    `<select data-auto="${k}">${opts.map(([o, l]) => `<option value="${o}"${o === v ? " selected" : ""}>${named(l)}</option>`).join("")}</select>`
  const num = (k: string, v: number) => `<input type="number" min="1" step="${k === "lots" ? 1 : "any"}" data-auto="${k}" value="${v}">`
  const sw = (attr: string, v: boolean, label: string) => `<div class="line"><span>${label}</span><span class="grow"></span><span class="switch"><input type="checkbox" ${attr}${v ? " checked" : ""}></span></div>`
  return `<h3>Auto trade</h3><section class="card">
    ${sw('data-auto="on"', on, "<b>Trade footprint imbalances</b>")}
    <div class="muted small" data-live="auto">${autoStatus()}</div>
    <div class="grid">
      <label>Enter${pick("where", WHERE, a.where)}</label>
      <label>Opposite imbalance${pick("opposite", OPPOSITE, a.opposite)}</label>
      <label>Target${pick("target", TARGETS, a.target)}</label>
      <label>Stop loss${pick("stop", STOPS, a.stop)}</label>
      ${a.target === "points" || a.stop === "points" ? `
        ${a.target === "points" ? `<label>Target (chart pts)${num("targetPts", a.targetPts)}</label>` : "<span></span>"}
        ${a.stop === "points" ? `<label>Stop (chart pts)${num("stopPts", a.stopPts)}</label>` : "<span></span>"}` : ""}
      <label>Lots${num("lots", a.lots)}</label>
    </div>
    ${sw('data-auto="block"', a.block, "Skip if an opposite zone is in the way")}
    ${a.block ? `<label>Look ahead for zones, at most (chart pts)${num("blockPts", a.blockPts)}</label>` : ""}
    ${sw('data-auto="retest"', a.retest, "Enter on a retest of a zone (once each)")}
    ${sw('data-auto="trendOnly"', a.trendOnly, "Only trade with the trend")}
    ${sw('data-pref="lines"', st.prefs.lines, "Trade lines on the chart")}
  </section>`
}

const FEED: Record<Exclude<Signal["state"], "ok">, string> = {
  off: "Switch on imbalances in the extension's popup.",
  "need-footprint": "Set the chart type to Volume footprint.",
  loading: "Waiting for TradingView's footprint…",
  intraday: "Use an intraday timeframe.",
  "other-day": "Scroll back to the newest candle: signals wait while an older day is on screen.",
}
const chartName = (symbol: string, res: string) => `${symbol.replace(/^.*:/, "")} ${/^\d+$/.test(res) ? `${res}m` : res}`

function autoStatus() {
  const a = st.prefs.auto
  const on = a.on && a.owner === TAB
  const s = signal && Date.now() - signal.at < 6000 ? signal.s : null
  const lines: string[] = []
  if (a.on && !on) lines.push(`Running in another tab (${chartName(a.symbol, a.res)}). Switch on to run it here instead.`)
  if (on) lines.push(`On for ${chartName(a.symbol, a.res)}, this tab only.`)
  if (!s) lines.push(on ? `No signal from ${chartName(a.symbol, a.res)}: keep that chart open.` : "Waiting for the chart…")
  else if (s.state !== "ok") lines.push(FEED[s.state])
  else {
    lines.push(`Trend: ${s.trend > 0 ? "up" : s.trend < 0 ? "down" : "none yet"}`)
    const show = (dir: 1 | -1) => {
      const p = planLevels(s.quote.c, dir, s, a)
      const wall = typeof p === "string" ? null : blocker(s.quote.c, dir, p.target, s.zones, a)
      if (wall) return `${dir > 0 ? "Buy" : "Sell"}: blocked by a ${zoneName(wall)}`
      return typeof p === "string" ? `${dir > 0 ? "Buy" : "Sell"}: ${p}` : `${dir > 0 ? "Buy" : "Sell"} after this candle: target ${p.target == null ? "none" : fmtInr(p.target)}, stop ${p.sl == null ? "none" : fmtInr(p.sl)}`
    }
    const both = [show(1), show(-1)]
    lines.push(...(autoPosition(st, s.quote.symbol) ? ["In a trade."] : both))
  }
  if (autoNote) lines.push(`Last: ${autoNote}`)
  return lines.map(esc).join("<br>")
}

const chartMove = (p: PaperState["positions"][number], at: number) => round2(chartDir(p) * (at - p.entryUnder))
/** How far the target and stop are from the entry, in the chart's full points. */
const levelPts = (p: PaperState["positions"][number]) =>
  [["Tgt", p.target] as const, ["SL", p.sl] as const].filter(([, v]) => v != null).map(([l, v]) => `${l} ${signedPts(chartMove(p, v!)).replace(" pts", "")}`).join(" · ")

function positionRow(p: PaperState["positions"][number]) {
  const m = mtm(p)
  return `<section class="card pos" data-pos="${p.id}">
    <div class="line"><b>${esc(p.label)}</b><span class="badge ${p.side === "BUY" ? "b" : "s"}">${p.side} ${p.qty}</span>
      <span class="grow"></span><span data-live="pts-${p.id}">${pts(pricePoints(m, p.qty))}</span><span data-live="pnl-${p.id}">${pnl(m)}</span></div>
    <div class="line small"><span>${esc(chartNameOf(p.label))} ${fmtInr(p.entryUnder)} → <span data-live="under-${p.id}">${fmtInr(p.lastUnder)}</span></span><span class="grow"></span><span data-live="move-${p.id}">${pts(chartMove(p, p.lastUnder))}</span></div>
    <div class="line muted small">Avg ${fmtInr(p.entry)} · LTP <span data-live="ltp-${p.id}">${fmtInr(p.last)}</span>
      · ${p.openedAt.slice(11, 16)}<span class="grow"></span><span data-live="levels-${p.id}">${levelPts(p)}</span></div>
    <div class="line">
      <label class="inline">SL<input type="number" step="any" data-level="sl" value="${p.sl ?? ""}" placeholder="—"></label>
      <label class="inline">Tgt<input type="number" step="any" data-level="target" value="${p.target ?? ""}" placeholder="—"></label>
      <span class="grow"></span><button class="ghost" data-exit="${p.id}">Exit</button>
    </div></section>`
}

function todaysTrades() {
  const ts = st.trades.filter((t) => t.date === today()).slice().reverse()
  if (!ts.length) return ""
  return `<h3>Closed today <span class="muted">${ts.length}</span></h3>
    ${ts.map((t) => `<div class="mini"><span>${t.exitAt.slice(11, 16)}</span><span class="grow">${esc(t.label)} · ${esc(t.reason)}${isModelled(t) ? `<br><span class="muted">${esc(chartNameOf(t.label))} ${fmtInr(t.entryUnder)} → ${fmtInr(t.exitUnder)} · ${signedPts(t.points)}</span>` : ""}</span>${pts(tradePoints(t))}${pnl(t.net)}</div>`).join("")}`
}

// ---------- journal tab ----------
const MISTAKES = ["", "Early entry", "Late entry", "Chased", "Early exit", "Late exit", "No stop", "Moved stop", "Against plan", "Over-traded", "Size too big", "Revenge trade"]

function journalTab() {
  const list = st.trades.filter((t) => journalFilter === "all" || t.date === today()).slice().reverse()
  return `<div class="row2 seg">
      <button class="${journalFilter === "today" ? "on" : ""}" data-jf="today">Today</button>
      <button class="${journalFilter === "all" ? "on" : ""}" data-jf="all">All (${st.trades.length})</button>
    </div>
    ${list.length ? list.map(journalCard).join("") : `<div class="empty">No trades ${journalFilter === "today" ? "today" : "yet"}.</div>`}`
}

function journalCard(t: Trade) {
  const openCard = openTrade === t.id
  const stars = [1, 2, 3, 4, 5].map((n) => `<button class="star${n <= t.rating ? " on" : ""}" data-star="${n}">★</button>`).join("")
  return `<section class="card" data-trade="${t.id}">
    <div class="line clickable" data-toggle="${t.id}"><b>${esc(t.label)}</b>
      <span class="badge ${t.direction === "LONG" ? "b" : "s"}">${t.direction}</span><span class="grow"></span>${pts(tradePoints(t))}${pnl(t.net)}</div>
    <div class="line muted small">${t.date} · ${t.entryAt.slice(11, 16)}→${t.exitAt.slice(11, 16)} · ${fmtInr(t.entry)}→${fmtInr(t.exit)}
      · chart ${signedPts(t.points)} · ${esc(t.reason)}${t.setup ? ` · ${esc(t.setup)}` : ""}</div>
    ${openCard ? `
      <div class="grid">
        <label>Setup<input list="nselab-setups-j" data-j="setup" value="${esc(t.setup)}"></label>
        <label>Mistake<select data-j="mistake">${MISTAKES.map((m) => `<option value="${esc(m)}"${m === t.mistake ? " selected" : ""}>${m || "None"}</option>`).join("")}</select></label>
      </div>
      <datalist id="nselab-setups-j">${[...new Set(st.trades.map((x) => x.setup).filter(Boolean))].map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <div class="line"><span class="muted small">Rating</span>${stars}</div>
      <label class="wide">Tags<input data-j="tags" value="${esc(t.tags)}" placeholder="comma, separated"></label>
      <label class="wide">Notes<textarea data-j="note" rows="3" placeholder="What did you see? What would you do again?">${esc(t.note)}</textarea></label>
      <div class="muted small">Gross ${inr(t.gross)} · charges ${inr(t.charges)} · ${t.lots} lot${t.lots > 1 ? "s" : ""} (${t.qty})</div>`
    : t.note ? `<div class="small note">${esc(t.note)}</div>` : ""}
  </section>`
}

// ---------- stats tab ----------
function statsTab() {
  const s = stats(st.trades)
  const f = funds(st)
  const box = (l: string, v: string) => `<div class="stat"><label>${l}</label><span>${v}</span></div>`
  const pf = s.profitFactor === Infinity ? "∞" : s.profitFactor.toFixed(2)
  const tbl = (title: string, rows: { key: string; trades: number; wins: number; net: number; pts: number }[], n = 12) => rows.length ? `
    <h3>${title}</h3><table><tr><th></th><th>Trades</th><th>Win %</th><th>Points</th><th>Net</th></tr>
    ${rows.slice(0, n).map((r) => `<tr><td>${esc(r.key)}</td><td>${r.trades}</td><td>${Math.round((r.wins / r.trades) * 100)}%</td><td>${pnlPts(r.pts)}</td><td>${pnl(r.net, 0)}</td></tr>`).join("")}</table>` : ""
  const pnlPts = (x: number) => pts(x).replace(" pts<", "<")
  return `<div class="stats">
      ${box("Net P&amp;L", pnl(s.net, 0))}${box("Equity", inr(f.cash + f.mtm, 0))}
      ${box("Points", pts(s.pricePoints))}${box("Chart points", pts(s.points))}
      ${box("Trades", String(s.trades))}${box("Win rate", `${s.winRate.toFixed(0)}%`)}
      ${box("Avg win", pnl(s.avgWin, 0))}${box("Avg loss", pnl(s.avgLoss, 0))}
      ${box("Profit factor", pf)}${box("Max drawdown", pnl(s.maxDrawdown, 0))}
      ${box("Best", pnl(s.best, 0))}${box("Worst", pnl(s.worst, 0))}
      ${box("Charges", inr(s.charges, 0))}
    </div>
    <div class="muted small">Points are the contract's own price (exit − entry), before charges: compare them with the average price and LTP in Zerodha. Chart points are the move on the chart. Neither is multiplied by lots.</div>
    ${tbl("By day", s.byDay, 15)}${tbl("By setup", s.bySetup)}${tbl("By mistake", s.byMistake)}`
}

// ---------- funds tab ----------
function fundsTab() {
  const f = funds(st)
  const p = st.prefs
  const sw = (k: string, on: boolean, label: string) => `<div class="line"><span>${label}</span><span class="grow"></span><span class="switch"><input type="checkbox" data-pref="${k}"${on ? " checked" : ""}></span></div>`
  const num = (k: string, v: number, label: string) => `<label>${label}<input type="number" step="any" min="0" data-pref="${k}" value="${v}"></label>`
  return `<section class="card">
      <div class="stats">
        <div class="stat"><label>Capital put in</label><span>${inr(st.capital, 0)}</span></div>
        <div class="stat"><label>Cash</label><span>${inr(f.cash, 0)}</span></div>
        <div class="stat"><label>Used margin</label><span>${inr(f.used, 0)}</span></div>
        <div class="stat"><label>Available</label><span>${inr(f.available, 0)}</span></div>
      </div>
      <div class="line"><input type="number" min="0" step="any" data-amount placeholder="Amount ₹">
        <button class="ghost" data-act="deposit">Add</button><button class="ghost" data-act="withdraw">Withdraw</button></div>
    </section>
    <h3>Export</h3>
    <section class="card">
      <div class="muted small">CSV files go to your Downloads folder, in “NSE Lab paper”: trades (with your journal), orders and funds.</div>
      <div class="row2"><button class="ghost" data-act="csv">Export CSV</button><button class="ghost" data-act="backup">Backup (JSON)</button></div>
      <div class="row2"><button class="ghost" data-act="restore">Restore backup…</button></div>
      ${sw("autoCsv", p.autoCsv, "Update the CSV files after every trade")}
    </section>
    <h3>Rules</h3>
    <section class="card">
      ${sw("squareOff", p.squareOff, "Square off at 15:20 (intraday)")}
      <div class="grid">
        ${num("premium", p.premium, "Index chart: ATM premium ₹")}
        ${num("delta", p.delta, "… moves per index point")}
        ${num("shortMarginPerLot", p.shortMarginPerLot, "Sold option margin / lot ₹")}
        ${num("futMarginPct", p.futMarginPct, "Futures margin %")}
      </div>
      <div class="muted small">On an index chart you buy the ATM option the way the Strategy Lab models it. Open a real option's chart to trade its own premium.</div>
    </section>
    <h3>Reset</h3>
    <section class="card"><div class="line"><input type="number" min="1000" step="any" data-capital value="${st.capital}">
      <button class="danger" data-act="reset">Reset account</button></div>
      <div class="muted small">Clears positions, trades, orders and the journal, and starts again with this capital. Export first to keep them.</div></section>`
}

// ---------- events ----------
async function exitNow(id: string) {
  const p = st.positions.find((x) => x.id === id)
  if (!p) return
  const q = quotes.get(p.contract.kind === "model" ? p.contract.underlying : p.contract.symbol)
  const t = close(st, p.id, q ? q.c : p.lastUnder, q ? quoteTime(q) : p.openedAt, "Manual")
  if (t) sayClosed(t, "Closed")
  await commit(t ? [t] : [])
}
const sayClosed = (t: Trade, what = t.reason) => say(`${what}: ${t.label} ${signedPts(tradePoints(t))}, ${t.net >= 0 ? "+" : ""}${inr(t.net)}`)

panel.addEventListener("click", async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("button,[data-toggle]")
  if (!el || !alive()) return
  const d = el.dataset
  if (d.tab) { st.prefs.tab = d.tab as PaperState["prefs"]["tab"]; await commit(); return }
  if (d.act === "min" || d.act === "max") { st.prefs.min = d.act === "min"; await commit(); return }
  if (d.jf) { journalFilter = d.jf as "today" | "all"; render(); return }
  if (d.toggle) { openTrade = openTrade === d.toggle ? null : d.toggle; render(); return }
  if (d.order) {
    const i = inst()
    if (!i || !active) return say("No price yet: open a chart")
    const err = open(st, {
      inst: i, quote: active, action: d.order as "BUY" | "SELL" | "CE" | "PE", lots: ticket.lots,
      slPts: ticket.sl ? Number(ticket.sl) : null, tgtPts: ticket.tgt ? Number(ticket.tgt) : null, setup: ticket.setup,
    })
    if (err) return say(err)
    const p = st.positions[st.positions.length - 1]
    say(`${p.side === "BUY" ? "Bought" : "Sold"} ${p.qty} ${p.label} at ${fmtInr(p.entry)}`)
    await commit()
    return
  }
  if (d.exit) {
    await exitNow(d.exit)
    return
  }
  if (d.star) {
    const t = st.trades.find((x) => x.id === el.closest<HTMLElement>("[data-trade]")?.dataset.trade)
    if (!t) return
    t.rating = t.rating === Number(d.star) ? 0 : Number(d.star)
    await commit()
    return
  }
  if (d.act === "deposit" || d.act === "withdraw") {
    const amt = Number(root.querySelector<HTMLInputElement>("[data-amount]")?.value)
    const err = moveFunds(st, d.act, amt)
    if (err) return say(err)
    await commit()
    return
  }
  if (d.act === "csv") { exportFiles(false); say("Saved to Downloads / NSE Lab paper"); return }
  if (d.act === "backup") { backup(); say("Backup saved to Downloads / NSE Lab paper"); return }
  if (d.act === "restore") { restore(); return }
  if (d.act === "reset") {
    const cap = Number(root.querySelector<HTMLInputElement>("[data-capital]")?.value)
    if (!(cap >= 1000)) return say("Starting capital must be at least ₹1,000")
    if (!confirm(`Reset the paper account to ₹${fmtInr(cap, 0)}? All trades and journal notes are cleared. Export first to keep them.`)) return
    st = fresh(cap, { ...st.prefs, tab: "trade" })
    await commit()
    say("Account reset")
  }
})

panel.addEventListener("input", (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.t) {
    const k = el.dataset.t as keyof typeof ticket
    if (k === "lots") ticket.lots = Math.max(1, Math.round(Number(el.value) || 1))
    else ticket[k] = el.value
  }
})

panel.addEventListener("change", async (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  if (!alive()) return
  const d = el.dataset
  if (d.auto) {
    const a = st.prefs.auto
    if (d.auto === "on") {
      const want = (el as HTMLInputElement).checked
      if (want && !active) { say("No price yet: open a chart"); render(); return }
      autoNote = ""
      if (want) Object.assign(a, { on: true, owner: TAB, symbol: active!.symbol, res: active!.res, seen: 0, acted: 0, used: [], retested: [] })
      else a.on = false
    } else if (d.auto === "trendOnly" || d.auto === "block" || d.auto === "retest") a[d.auto] = (el as HTMLInputElement).checked
    else if (d.auto === "lots" || d.auto === "blockPts" || d.auto === "targetPts" || d.auto === "stopPts") {
      const n = d.auto === "lots" ? Math.round(Number(el.value)) : Number(el.value)
      if (!(n > 0)) { render(); return }
      a[d.auto] = n
    } else (a as unknown as Record<string, string>)[d.auto] = el.value
    await commit()
    return
  }
  if (d.act === "lotsize") {
    const i = inst()
    const n = Math.round(Number(el.value))
    if (i && n >= 1) { st.prefs.lotSizes[i.root] = n; await commit() }
    return
  }
  if (d.level) {
    const p = st.positions.find((x) => x.id === el.closest<HTMLElement>("[data-pos]")?.dataset.pos)
    if (!p) return
    const v = el.value.trim() === "" ? null : Number(el.value)
    p[d.level as "sl" | "target"] = v != null && Number.isFinite(v) ? v : null
    sendLines()
    await save()
    return
  }
  if (d.j) {
    const t = st.trades.find((x) => x.id === el.closest<HTMLElement>("[data-trade]")?.dataset.trade)
    if (!t) return
    ;(t as unknown as Record<string, string>)[d.j] = el.value
    await save()     // no re-render: keep the cursor where it is
    return
  }
  if (d.pref) {
    const prefs = st.prefs as unknown as Record<string, unknown>
    if (el instanceof HTMLInputElement && el.type === "checkbox") prefs[d.pref] = el.checked
    else {
      const n = Number(el.value)
      if (!Number.isFinite(n) || n < 0) return
      prefs[d.pref] = n
    }
    await commit()
  }
})

function restore() {
  const input = document.createElement("input")
  input.type = "file"
  input.accept = ".json,application/json"
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    try {
      const v = JSON.parse(await file.text())
      if (v?.v !== 1 || !Array.isArray(v.trades)) throw new Error()
      if (!confirm(`Replace this paper account with the backup (${v.trades.length} trades)?`)) return
      st = normalise(v)
      await commit()
      say("Backup restored")
    } catch {
      say("That file isn't a paper trading backup")
    }
  }
  input.click()
}

// dragging by the header
panel.addEventListener("pointerdown", (e) => {
  const h = (e.target as HTMLElement).closest("[data-drag]")
  if (!h || (e.target as HTMLElement).closest("button")) return
  const r = panel.getBoundingClientRect()
  const dx = e.clientX - r.left, dy = e.clientY - r.top
  const move = (ev: PointerEvent) => {
    panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - dx))}px`
    panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`
  }
  const up = () => {
    window.removeEventListener("pointermove", move)
    window.removeEventListener("pointerup", up)
    st.prefs.x = parseFloat(panel.style.left)
    st.prefs.y = parseFloat(panel.style.top)
    save()
  }
  window.addEventListener("pointermove", move)
  window.addEventListener("pointerup", up)
})

// TradingView's own shortcuts must not fire while typing in the panel
for (const t of ["keydown", "keyup", "keypress"]) panel.addEventListener(t, (e) => e.stopPropagation())

// ---------- prices from the overlay ----------
let lastLive = 0
async function onMessage(e: MessageEvent) {
  if (stopped || e.source !== window || e.data?.source !== "nselab-page") return
  if (!alive()) return stop()
  if (e.data.want === "trades") return sendLines(true)
  if (e.data.signal) return onSignal(e.data.signal as Signal)
  if (e.data.paper) return onLine(e.data.paper)
  if (!Array.isArray(e.data.quotes)) return
  const qs = e.data.quotes as Quote[]
  const prevActive = active ? `${active.symbol}|${classify(active).kind}` : ""
  for (const q of qs) {
    if (!Number.isFinite(q.c)) continue
    quotes.set(q.symbol, q)
    if (q.active) active = q
  }
  if (!active && qs.length) active = qs[0]
  if (!loaded) return
  const closed: Trade[] = []
  for (const q of qs) closed.push(...onQuote(st, q))
  if (closed.length) {
    for (const t of closed) sayClosed(t)
    await commit(closed)
    return
  }
  const nowActive = active ? `${active.symbol}|${classify(active).kind}` : ""
  if (nowActive !== prevActive && st.prefs.tab === "trade") { render(); return }
  // live numbers without re-rendering (keeps focus in inputs); saved now and then
  updateLive()
  if (st.positions.length && Date.now() - lastLive > 5000) { lastLive = Date.now(); save() }
}

async function onSignal(s: Signal) {
  if (!loaded || !Number.isFinite(s.quote?.c)) return
  const a = st.prefs.auto
  const mine = a.on && a.owner === TAB
  if (mine ? s.quote.symbol === a.symbol && s.quote.res === a.res : s.quote.active) signal = { s, at: Date.now() }
  if (!mine) return
  const done = autoStep(st, s)
  if (done.note) autoNote = done.note
  for (const t of done.closed) sayClosed(t)
  if (done.opened) {
    const p = st.positions[st.positions.length - 1]
    say(`Auto: bought ${p.qty} ${p.label} at ${fmtInr(p.entry)}`.replace("bought", p.side === "BUY" ? "bought" : "sold"))
  }
  if (done.opened || done.closed.length) await commit(done.closed)
  else if (done.changed) await save()
}

/** A stop or target dragged on the chart, or its Exit tag clicked. */
async function onLine(m: { id?: string; level?: string; price?: number; exit?: string }) {
  if (!loaded) return
  if (m.exit) return exitNow(m.exit)
  const p = st.positions.find((x) => x.id === m.id)
  if (!p || (m.level !== "sl" && m.level !== "target") || !Number.isFinite(m.price)) return
  p[m.level] = round2(m.price!)
  say(`${m.level === "sl" ? "Stop" : "Target"} moved to ${fmtInr(m.price!)}`)
  await commit()
}

function updateLive() {
  sendLines()
  const set = (k: string, html: string) => root.querySelectorAll(`[data-live="${k}"]`).forEach((el) => { el.innerHTML = html })
  const f = funds(st)
  const dayNet = round2(st.trades.filter((t) => t.date === today()).reduce((a, t) => a + t.net, 0))
  set("avail", inr(f.available, 0))
  set("mtm", pnl(f.mtm, 0))
  set("mtmpts", pts(openPts()))
  set("daypts", pts(dayPts()))
  set("auto", autoStatus())
  set("day", pnl(round2(dayNet + f.mtm), 0))
  if (active) set("ltp", fmtInr(active.c))
  for (const p of st.positions) {
    set(`pnl-${p.id}`, pnl(mtm(p)))
    set(`pts-${p.id}`, pts(pricePoints(mtm(p), p.qty)))
    set(`ltp-${p.id}`, fmtInr(contractPrice(p, p.lastUnder)))
    set(`move-${p.id}`, pts(chartMove(p, p.lastUnder)))
    set(`levels-${p.id}`, levelPts(p))
    set(`under-${p.id}`, fmtInr(p.lastUnder))
  }
}

// ---------- start ----------
function applySettings(s: Partial<Settings> | undefined) {
  settings = { ...DEFAULTS, ...(s ?? {}) }
  visible = settings.paper
  render()
}

const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
  if (!alive()) return stop()
  if (area !== "local") return
  if (changes[STORAGE_KEY]) applySettings(changes[STORAGE_KEY].newValue as Partial<Settings>)
  if (changes[PAPER_KEY] && !saving) {   // another TradingView tab traded
    st = normalise(changes[PAPER_KEY].newValue)
    render()
  }
}

function stop() {
  stopped = true
  clearInterval(statusTimer)
  window.removeEventListener("message", onMessage)
  try { chrome.storage.onChanged.removeListener(onStorage) } catch {}
  host.remove()
}
document.addEventListener("nselab-paper-stop", stop, { once: true })

window.addEventListener("message", onMessage)
const statusTimer = setInterval(() => { if (loaded && alive()) updateLive() }, 2000)
chrome.storage.onChanged.addListener(onStorage)
chrome.storage.local.get([PAPER_KEY, STORAGE_KEY]).then((v: Record<string, unknown>) => {
  st = normalise(v[PAPER_KEY])
  loaded = true
  applySettings(v[STORAGE_KEY] as Partial<Settings>)
})
new MutationObserver(() => panel.classList.toggle("dark", document.documentElement.classList.contains("theme-dark"))).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })

function css() {
  return `
  :host { all: initial; }
  .panel { --bg: oklch(1 0 0); --fg: oklch(0.147 0.004 49.25); --muted: oklch(0.553 0.013 58.071); --border: oklch(0.923 0.003 48.717);
    --card: oklch(0.985 0.001 106.423); --accent: oklch(0.6 0.15 155); --up: oklch(0.6 0.15 155); --down: oklch(0.6 0.21 25);
    --buy: oklch(0.55 0.19 260); --sell: oklch(0.64 0.2 40);
    position: fixed; width: 360px; max-height: calc(100vh - 120px); display: flex; flex-direction: column;
    background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / .18); font: 13px/1.4 Inter, system-ui, -apple-system, sans-serif; overflow: hidden; }
  .panel.dark { --bg: oklch(0.147 0.004 49.25); --fg: oklch(0.985 0.001 106.423); --muted: oklch(0.709 0.01 56.259); --border: oklch(1 0 0 / 12%);
    --card: oklch(0.216 0.006 56.043); --up: oklch(0.72 0.16 155); --down: oklch(0.68 0.19 25); --buy: oklch(0.62 0.18 260); --sell: oklch(0.68 0.18 45); }
  .panel.min { width: auto; }
  * { box-sizing: border-box; }
  header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: grab; user-select: none; border-bottom: 1px solid var(--border); }
  .panel.min header { border: 0; }
  header b { font-size: 14px; font-weight: 600; }
  header .icon { margin-left: auto; }
  .muted { color: var(--muted); } .small { font-size: 11.5px; }
  .up { color: var(--up); } .down { color: var(--down); }
  .strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .strip div, .stat { display: grid; gap: 1px; }
  .strip label, .stat label { font-size: 11px; color: var(--muted); }
  .strip span { font-weight: 600; font-variant-numeric: tabular-nums; }
  .pts { font-size: 12px; font-weight: 500; white-space: nowrap; font-variant-numeric: tabular-nums; }
  nav { display: flex; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--border); }
  .tab { flex: 1; border: 0; background: none; color: var(--muted); padding: 6px 0; border-radius: 8px; font: inherit; font-weight: 500; cursor: pointer; }
  .tab.on { background: var(--card); color: var(--fg); box-shadow: inset 0 0 0 1px var(--border); }
  .body { overflow: auto; padding: 10px 12px 12px; display: grid; gap: 8px; align-content: start; }
  .card { border: 1px solid var(--border); background: var(--card); border-radius: 12px; padding: 10px 12px; display: grid; gap: 8px; }
  h3 { margin: 6px 2px 0; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  label { display: grid; gap: 3px; font-size: 11.5px; color: var(--muted); }
  label.inline { display: flex; align-items: center; gap: 4px; }
  label.inline input { width: 84px; }
  input, select, textarea { width: 100%; padding: 5px 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; font-size: 13px; }
  textarea { resize: vertical; }
  input:focus, select:focus, textarea:focus { outline: 2px solid color-mix(in oklch, var(--buy) 40%, transparent); outline-offset: 0; }
  button { font: inherit; cursor: pointer; border-radius: 8px; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .buy, .sell { border: 0; color: white; padding: 8px 0; font-weight: 600; }
  .buy { background: var(--buy); } .sell { background: var(--sell); }
  .buy:hover, .sell:hover { filter: brightness(1.08); }
  .ghost { border: 1px solid var(--border); background: var(--bg); color: var(--fg); padding: 5px 10px; }
  .ghost:hover { background: var(--card); }
  .danger { border: 0; background: var(--down); color: white; padding: 5px 10px; white-space: nowrap; }
  .icon { border: 0; background: none; color: var(--muted); font-size: 15px; width: 24px; height: 24px; line-height: 1; }
  .icon:hover { background: var(--card); color: var(--fg); }
  .seg button { border: 1px solid var(--border); background: var(--bg); color: var(--muted); padding: 5px 0; }
  .seg button.on { color: var(--fg); background: var(--card); font-weight: 600; }
  .quote { display: grid; gap: 2px; } .quote b { font-weight: 600; }
  .line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; } .grow { flex: 1; }
  .clickable { cursor: pointer; }
  .badge { font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 99px; }
  .badge.b { color: var(--buy); background: color-mix(in oklch, var(--buy) 14%, transparent); }
  .badge.s { color: var(--sell); background: color-mix(in oklch, var(--sell) 14%, transparent); }
  .empty { color: var(--muted); text-align: center; padding: 14px 0; border: 1px dashed var(--border); border-radius: 12px; }
  .mini { display: flex; gap: 8px; font-size: 12px; padding: 2px 4px; font-variant-numeric: tabular-nums; }
  .note { white-space: pre-wrap; color: var(--muted); }
  .star { border: 0; background: none; color: var(--border); font-size: 17px; padding: 0 1px; }
  .star.on { color: oklch(0.76 0.17 88); }
  .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; }
  .stats .stat span { font-weight: 600; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  th { text-align: right; font-weight: 500; color: var(--muted); padding: 3px 4px; }
  td { text-align: right; padding: 3px 4px; border-top: 1px solid var(--border); }
  th:first-child, td:first-child { text-align: left; }
  .switch { position: relative; width: 32px; height: 18px; flex: none; }
  .switch input { appearance: none; margin: 0; padding: 0; width: 100%; height: 100%; border: 0; border-radius: 99px; background: var(--border); cursor: pointer; }
  .switch input:checked { background: var(--accent); }
  .switch input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: white; transition: transform .15s; }
  .switch input:checked::after { transform: translateX(14px); }
  .toast { position: absolute; left: 12px; right: 12px; bottom: 10px; padding: 8px 10px; border-radius: 10px; background: var(--fg); color: var(--bg);
    font-size: 12px; opacity: 0; transform: translateY(6px); transition: .2s; pointer-events: none; }
  .toast.on { opacity: 1; transform: none; }
  `
}
