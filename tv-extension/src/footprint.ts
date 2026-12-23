/**
 * The live footprint panel on TradingView. Runs in the extension's own world: the overlay (page world)
 * reads the footprint and posts it here; this draws the panel, answers the popup and saves the CSV.
 */
import { footprintCsv, type FpCandle, type Reading } from "./footprint/model"
import { FP_CSS, readingHtml } from "./footprint/view"
import { DEFAULTS, STORAGE_KEY, type Settings } from "./settings"

const HOST_ID = "nselab-footprint-host"
const POS_KEY = "nselab-footprint-pos"
document.dispatchEvent(new CustomEvent("nselab-footprint-stop"))   // an older copy, before the extension reloaded
document.getElementById(HOST_ID)?.remove()

const stop = new AbortController()
document.addEventListener("nselab-footprint-stop", () => { stop.abort(); host.remove() }, { signal: stop.signal })
const alive = () => !stop.signal.aborted && !!chrome.runtime?.id

let settings: Settings = { ...DEFAULTS }
let reading: Reading | null = null
let pos: { x: number; y: number; min: boolean } = { x: 72, y: 120, min: false }

const host = document.createElement("div")
host.id = HOST_ID
host.style.cssText = "position:fixed;z-index:2147482999;top:0;left:0;width:0;height:0;"
const root = host.attachShadow({ mode: "open" })
root.innerHTML = `<style>
  .panel { --bg: oklch(1 0 0); --fg: oklch(0.147 0.004 49.25); --muted: oklch(0.553 0.013 58.071); --border: oklch(0.923 0.003 48.717);
    --up: oklch(0.53 0.15 155); --down: oklch(0.55 0.21 25);
    position: fixed; width: 264px; box-sizing: border-box; background: var(--bg); color: var(--fg); border: 1px solid var(--border);
    border-radius: 12px; box-shadow: 0 8px 28px oklch(0 0 0 / 18%); font: 12.5px/1.45 Inter, system-ui, sans-serif; }
  .panel.dark { --bg: oklch(0.216 0.006 56.043); --fg: oklch(0.985 0.001 106.423); --muted: oklch(0.709 0.01 56.259); --border: oklch(1 0 0 / 12%);
    --up: oklch(0.72 0.16 155); --down: oklch(0.7 0.18 25); }
  header { display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 12px; cursor: move; user-select: none; touch-action: none; }
  header b { flex: 1; }
  button { border: 0; background: none; color: var(--muted); font: inherit; padding: 2px 7px; border-radius: 6px; cursor: pointer; }
  button:hover { color: var(--fg); background: var(--border); }
  .body { display: grid; gap: 7px; padding: 0 12px 12px; max-height: calc(100vh - 190px); overflow: auto; }
  .min .body { display: none; }
  ${FP_CSS}</style>
  <div class="panel"><header><b>Footprint</b><button data-act="csv" title="Save this day's footprint as CSV">CSV</button><button data-act="min" title="Minimise or open">–</button></header><div class="body"></div></div>`
const panel = root.querySelector<HTMLDivElement>(".panel")!
const body = root.querySelector<HTMLDivElement>(".body")!

let shown = ""
function render() {
  if (!alive()) return
  if (!settings.on || !settings.footprint || !settings.fpPanel) { host.remove(); return }
  if (!host.isConnected) (document.body ?? document.documentElement).appendChild(host)
  panel.classList.toggle("dark", document.documentElement.classList.contains("theme-dark"))
  panel.classList.toggle("min", pos.min)
  panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 264, pos.x))}px`
  panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, pos.y))}px`
  const html = readingHtml(reading)
  if (html !== shown) body.innerHTML = shown = html
}

// ---------- drag, minimise, CSV ----------
const header = root.querySelector("header")!
header.addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest("button")) return
  const dx = e.clientX - panel.offsetLeft, dy = e.clientY - panel.offsetTop
  header.setPointerCapture(e.pointerId)
  const move = (m: PointerEvent) => { pos = { ...pos, x: m.clientX - dx, y: m.clientY - dy }; render() }
  header.addEventListener("pointermove", move)
  const end = () => { header.removeEventListener("pointermove", move); savePos() }
  header.addEventListener("lostpointercapture", end, { once: true })
})
const savePos = () => { if (alive()) chrome.storage.local.set({ [POS_KEY]: pos }) }
root.addEventListener("click", (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act
  if (act === "min") { pos.min = !pos.min; savePos(); render() }
  if (act === "csv") askCsv()
})

const askCsv = () => window.postMessage({ source: "nselab-ext", want: "footprint-csv" }, "*")
function saveCsv(d: { symbol: string; res: string; date: string; candles: FpCandle[] }) {
  if (!alive() || !d.candles.length) return
  chrome.runtime.sendMessage({
    type: "nselab-download", mime: "text/csv", text: footprintCsv(d.symbol, d.res, d.candles),
    filename: `NSE Lab footprint/${d.symbol.replace(/[^\w-]/g, "_")}-${d.res}-${d.date}.csv`, overwrite: false,
  })
}

// ---------- messages ----------
let csvAsked = 0
window.addEventListener("message", (e) => {
  if (e.source !== window || !alive()) return
  if (e.data?.source === "nselab-ext" && e.data.want === "footprint-csv") csvAsked = Date.now()
  if (e.data?.source !== "nselab-page") return
  if (e.data.footprint) { reading = e.data.footprint; render() }
  if (e.data.footprintDay && Date.now() - csvAsked < 5000) { csvAsked = 0; saveCsv(e.data.footprintDay) }
}, { signal: stop.signal })
window.addEventListener("resize", render, { signal: stop.signal })

chrome.runtime.onMessage.addListener((m: { type?: string }, _from: unknown, reply: (r: unknown) => void) => {
  if (!alive()) return
  if (m?.type === "nselab-footprint") reply(reading)
  if (m?.type === "nselab-footprint-csv") { askCsv(); reply(true) }
})
chrome.storage.onChanged.addListener((ch: Record<string, { newValue?: Partial<Settings> }>, area: string) => {
  if (area !== "local" || !ch[STORAGE_KEY] || !alive()) return
  settings = { ...DEFAULTS, ...(ch[STORAGE_KEY].newValue ?? {}) }
  render()
})
chrome.storage.local.get([STORAGE_KEY, POS_KEY]).then((v: Record<string, object | undefined>) => {
  settings = { ...DEFAULTS, ...(v[STORAGE_KEY] ?? {}) }
  pos = { ...pos, ...(v[POS_KEY] ?? {}) }
  render()
  window.postMessage({ source: "nselab-ext", want: "footprint" }, "*")
})
