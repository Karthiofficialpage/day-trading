/**
 * The Day results panel: every auto trade of the day on screen, old days included, with no replay. The overlay
 * (page world) works them out and draws them; this shows the list and keeps the panel's own rules. Nothing here
 * writes to the paper trading account.
 */
import { RETEST } from "./paper/auto"
import { DAY_DEFAULTS, DAY_KEY, type DayMessage, type DayPrefs } from "./paper/day"
import { guideHtml } from "./paper/guide"
import { chartNameOf, fmtInr, normalise, PAPER_KEY, signedPts, tradePoints, upgradeRules, type Prefs, type Trade } from "./paper/model"
import { DEFAULTS, STORAGE_KEY, type Settings } from "./settings"

const HOST_ID = "nselab-day-host"
document.dispatchEvent(new CustomEvent("nselab-day-stop"))   // an older copy, before the extension reloaded
document.getElementById(HOST_ID)?.remove()
const stop = new AbortController()
document.addEventListener("nselab-day-stop", () => { stop.abort(); host.remove() }, { signal: stop.signal })
const alive = () => !stop.signal.aborted && !!chrome.runtime?.id

let settings: Settings = { ...DEFAULTS }
let prefs: DayPrefs = { ...DAY_DEFAULTS }
let model: Partial<Prefs> = {}
let msg: DayMessage | null = null
let loaded = false

const host = document.createElement("div")
host.id = HOST_ID
host.style.cssText = "position:fixed;z-index:2147482998;top:0;left:0;width:0;height:0;"
const root = host.attachShadow({ mode: "open" })
root.innerHTML = `<style>
  .panel { --bg: oklch(1 0 0); --fg: oklch(0.147 0.004 49.25); --muted: oklch(0.553 0.013 58.071); --border: oklch(0.923 0.003 48.717);
    --card: oklch(0.985 0.001 106.423); --accent: oklch(0.6 0.15 155); --up: oklch(0.53 0.15 155); --down: oklch(0.55 0.21 25);
    position: fixed; width: 320px; max-height: calc(100vh - 140px); display: flex; flex-direction: column; box-sizing: border-box; background: var(--bg); color: var(--fg);
    border: 1px dashed var(--muted); border-radius: 14px; box-shadow: 0 8px 28px oklch(0 0 0 / 18%); font: 13px/1.4 Inter, system-ui, sans-serif; overflow: hidden; }
  .panel.dark { --bg: oklch(0.216 0.006 56.043); --fg: oklch(0.985 0.001 106.423); --muted: oklch(0.709 0.01 56.259); --border: oklch(1 0 0 / 12%);
    --card: oklch(0.147 0.004 49.25); --up: oklch(0.72 0.16 155); --down: oklch(0.7 0.18 25); }
  .panel.min .body { display: none; }
  * { box-sizing: border-box; }
  header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: grab; user-select: none; touch-action: none; }
  header button { margin-left: auto; border: 0; background: none; color: var(--muted); font: inherit; font-size: 15px; cursor: pointer; }
  .body { overflow: auto; padding: 0 12px 12px; display: grid; gap: 10px; }
  .muted { color: var(--muted); font-size: 11.5px; } .up { color: var(--up); } .down { color: var(--down); }
  #out { display: grid; gap: 8px; font-variant-numeric: tabular-nums; }
  .totals { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; } .totals b { display: block; }
  .trade { border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 7px 10px; }
  .trade div { display: flex; justify-content: space-between; gap: 8px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  label { display: grid; gap: 3px; font-size: 11.5px; color: var(--muted); }
  label.check { display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--fg); }
  label.check input { width: auto; accent-color: var(--accent); }
  select, input { width: 100%; padding: 5px 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; }
  summary { cursor: pointer; }
</style><div class="panel"><header><b>Day results</b><span class="muted" id="head"></span><button title="Minimise">–</button></header>
<div class="body"><div class="muted">What auto trade would have done on the day on screen. Not part of paper trading.</div><div id="out"></div><div id="guide"></div><div id="rules"></div></div></div>`
const panel = root.querySelector<HTMLDivElement>(".panel")!
const out = root.querySelector<HTMLDivElement>("#out")!
const rules = root.querySelector<HTMLDivElement>("#rules")!
const head = root.querySelector<HTMLSpanElement>("#head")!

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const cls = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : "")
const pts = (x: number) => `<span class="${cls(x)}">${signedPts(x)}</span>`
const inr = (x: number) => `<span class="${cls(x)}">${x > 0 ? "+" : x < 0 ? "−" : ""}₹${fmtInr(Math.abs(x), 0)}</span>`
const WAITING: Record<Exclude<DayMessage["state"], "ok">, string> = {
  off: "Switch on imbalances in the extension's popup.",
  "need-footprint": "Set the chart type to Volume footprint.",
  loading: "Waiting for TradingView's footprint for this day…",
  intraday: "Use an intraday timeframe, such as 1 or 5 minutes.",
}

function resultHtml() {
  if (!msg) return `<div class="muted">Waiting for the chart…</div>`
  if (msg.state !== "ok" || !msg.result) return `<div class="muted">${WAITING[msg.state === "ok" ? "loading" : msg.state]}</div>`
  const r = msg.result
  const n = r.trades.length
  const name = chartNameOf(r.trades[0]?.label ?? r.open?.label ?? "Chart")
  const level = (l: string, p: number | null | undefined, t: Trade) =>
    p == null ? "" : `<div class="muted"><span>${l} ${fmtInr(p)}</span>${pts((t.direction === "LONG" ? 1 : -1) * (p - t.entryUnder))}</div>`
  return `<div class="totals">${r.modelled ? `<div><span class="muted">${esc(name)}</span><b>${pts(r.moved)}</b></div>` : ""}<div><span class="muted">${r.modelled ? "Option" : "Points"}</span><b>${pts(r.points)}</b></div>
      <div><span class="muted">After charges</span><b>${inr(r.net)}</b></div>${r.modelled ? "" : `<div><span class="muted">Won</span><b>${r.wins} of ${n}</b></div>`}</div>
    <div class="muted">${r.modelled ? `Won ${r.wins} of ${n} · ` : ""}${n + (r.open ? 1 : 0)} trades, ${r.orders} orders (each buy and each sell counts as one)</div>
    ${msg.covered < msg.candles ? `<div class="down">Footprint loaded for ${msg.covered} of ${msg.candles} candles, so trades may be missing. Zoom out until the whole day is on screen.</div>` : ""}
    ${r.trades.map((t, i) => `<div class="trade"><div><b>${i + 1}. ${esc(t.label)}${t.setup === RETEST ? ` <span class="muted">retest</span>` : ""}</b><b>${pts(r.modelled ? t.points : tradePoints(t))}</b></div>
      <div class="muted"><span>${t.entryAt.slice(11, 16)} → ${t.exitAt.slice(11, 16)}</span><span>${esc(t.reason)}</span></div>
      ${r.modelled ? `<div><span>${esc(name)} ${fmtInr(t.entryUnder)} → ${fmtInr(t.exitUnder)}</span>${pts(t.points)}</div>` : ""}
      <div><span>Option ₹${fmtInr(t.entry)} → ₹${fmtInr(t.exit)}${r.modelled ? ` <span class="muted">est.</span>` : ""}</span>${pts(tradePoints(t))}</div>
      ${level("Target", t.target, t)}${level("Stop", t.sl, t)}
      <div><span class="muted">After charges</span>${inr(t.net)}</div></div>`).join("")}
    ${r.open ? `<div class="trade"><div><b>${n + 1}. ${esc(r.open.label)}</b><b>${pts(r.modelled ? r.open.move : r.open.pts)}</b></div><div class="muted"><span>${r.open.at.slice(11, 16)} · still open, not in the totals</span></div></div>` : ""}
    ${!n && !r.open ? `<div class="muted">No auto trades on this day.</div>` : ""}
    ${r.skipped.length ? `<details${n || r.open ? "" : " open"}><summary class="muted">${r.skipped.length} signals not traded</summary>${r.skipped.map((s) => `<div class="muted">${esc(s)}</div>`).join("")}</details>` : ""}`
}

function rulesHtml() {
  const pick = (k: keyof DayPrefs, opts: [string, string][]) => `<select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}"${v === prefs[k] ? " selected" : ""}>${l}</option>`).join("")}</select>`
  const num = (k: keyof DayPrefs) => `<input type="number" min="1" step="${k === "lots" ? 1 : "any"}" data-k="${k}" value="${prefs[k]}">`
  const check = (k: keyof DayPrefs, l: string) => `<label class="check"><input type="checkbox" data-k="${k}"${prefs[k] ? " checked" : ""}>${l}</label>`
  const lv = `${settings.step} level`, bd = `${settings.bandPts} band`
  return `<div class="grid">
    <label>Enter${pick("where", [["levels", `Only at a ${lv}`], ["all", "Every zone"]])}</label>
    <label>Opposite imbalance${pick("opposite", [["exit", "Exit"], ["reverse", "Exit and reverse"], ["ignore", "Keep the trade"]])}</label>
    <label>Target${pick("target", [["auto", "Auto (by trend)"], ["level", `Next ${lv}`], ["band", `Next level's ${bd}`], ["points", "Points"], ["none", "None"]])}</label>
    <label>Stop loss${pick("stop", [["candle", "Signal candle low / high"], ["auto", "Auto (by trend)"], ["level", `Last ${lv}`], ["band", `Behind its ${bd}`], ["points", "Points"]])}</label>
    ${prefs.target === "points" ? `<label>Target (chart pts)${num("targetPts")}</label>` : ""}${prefs.stop === "points" ? `<label>Stop (chart pts)${num("stopPts")}</label>` : ""}
    <label>Lots${num("lots")}</label></div>
    <div style="display:grid;gap:6px;margin-top:8px">${check("toZone", "Target an opposite zone if it comes first")}${prefs.toZone ? `<label>Skip if that zone is closer than (chart pts)${num("minRoom")}</label>` : ""}${check("retest", "Enter on a retest of a zone (once each)")}${check("trendOnly", "Only trade with the trend")}${check("lines", "Show on the chart")}</div>`
}

let shown = "", shownRules = "", shownGuide = ""
function render() {
  if (!alive() || !loaded) return
  if (!settings.on || !settings.day) { host.remove(); return }
  if (!host.isConnected) (document.body ?? document.documentElement).appendChild(host)
  panel.classList.toggle("dark", document.documentElement.classList.contains("theme-dark"))
  panel.classList.toggle("min", prefs.min)
  panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 320, prefs.x))}px`
  panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, prefs.y))}px`
  head.innerHTML = msg ? `${esc(msg.date)}${prefs.min && msg.result ? ` · ${pts(msg.result.modelled ? msg.result.moved : msg.result.points)}` : ""}` : ""
  const html = resultHtml(), r = rulesHtml()
  if (html !== shown) out.innerHTML = shown = html
  const g = guideHtml(model)
  if (g !== shownGuide) root.querySelector("#guide")!.innerHTML = shownGuide = g      // only when it changes: it stays open
  if (r !== shownRules) rules.innerHTML = shownRules = r
}

const send = () => { if (alive() && loaded) window.postMessage({ source: "nselab-ext", day: { rules: prefs, model } }, "*") }
const save = () => { if (alive()) chrome.storage.local.set({ [DAY_KEY]: prefs }) }

rules.addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement, k = el.dataset.k as keyof DayPrefs
  let v: unknown = el.value
  if (el.type === "checkbox") v = el.checked
  if (el.type === "number") {
    v = k === "lots" ? Math.round(Number(el.value)) : Number(el.value)
    if (!((v as number) > 0)) { el.value = String(prefs[k]); return }
  }
  prefs = { ...prefs, [k]: v }
  save(); send(); render()
})
const header = root.querySelector("header")!
header.querySelector("button")!.addEventListener("click", () => { prefs.min = !prefs.min; save(); render() })
header.addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest("button")) return
  const dx = e.clientX - panel.offsetLeft, dy = e.clientY - panel.offsetTop
  header.setPointerCapture(e.pointerId)
  const move = (m: PointerEvent) => { prefs.x = m.clientX - dx; prefs.y = m.clientY - dy; render() }
  header.addEventListener("pointermove", move)
  header.addEventListener("lostpointercapture", () => { header.removeEventListener("pointermove", move); save() }, { once: true })
})
for (const t of ["keydown", "keyup", "keypress"]) panel.addEventListener(t, (e) => e.stopPropagation())   // not TradingView's shortcuts

window.addEventListener("message", (e) => {
  if (e.source !== window || e.data?.source !== "nselab-page" || !alive()) return
  if (e.data.want === "day") send()
  if (e.data.day) { msg = e.data.day; render() }
}, { signal: stop.signal })
window.addEventListener("resize", render, { signal: stop.signal })

function take(v: Record<string, unknown>) {
  if (STORAGE_KEY in v) settings = { ...DEFAULTS, ...((v[STORAGE_KEY] as object) ?? {}) }
  if (DAY_KEY in v) prefs = { ...DAY_DEFAULTS, ...upgradeRules(v[DAY_KEY] as DayPrefs | undefined) }
  if (PAPER_KEY in v) {
    const { premium, delta, lotSizes, squareOff } = normalise(v[PAPER_KEY]).prefs
    model = { premium, delta, lotSizes, squareOff }
  }
}
chrome.storage.onChanged.addListener((ch: Record<string, { newValue?: unknown }>, area: string) => {
  if (area !== "local" || !alive()) return
  take(Object.fromEntries(Object.entries(ch).map(([k, c]) => [k, c.newValue])))
  send(); render()
})
chrome.storage.local.get([STORAGE_KEY, DAY_KEY, PAPER_KEY]).then((v: Record<string, unknown>) => {
  take(v)
  loaded = true
  send(); render()
})
