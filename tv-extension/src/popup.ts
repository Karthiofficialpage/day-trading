import type { Reading } from "./footprint/model"
import { FP_CSS, readingHtml } from "./footprint/view"
import { DEFAULTS, STORAGE_KEY, type Settings } from "./settings"

const inputs = [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-k]")]

async function load(): Promise<Settings> {
  const v = await chrome.storage.local.get(STORAGE_KEY)
  return { ...DEFAULTS, ...(v[STORAGE_KEY] ?? {}) }
}

load().then((s) => {
  const rec = s as unknown as Record<string, unknown>
  for (const el of inputs) {
    const k = el.dataset.k!
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = !!rec[k]
    else el.value = String(rec[k])
    el.addEventListener("change", async () => {
      const cur = (await load()) as unknown as Record<string, unknown>
      if (el instanceof HTMLInputElement && el.type === "checkbox") cur[k] = el.checked
      else if (el instanceof HTMLInputElement && el.type === "number") {
        const n = Number(el.value)
        if (!Number.isFinite(n) || n <= 0) return
        cur[k] = n
      } else cur[k] = el.value
      await chrome.storage.local.set({ [STORAGE_KEY]: cur })
    })
  }
})

// ---------- the live footprint of the TradingView tab in front ----------
const live = document.querySelector<HTMLDivElement>("#fp-live")!
const csv = document.querySelector<HTMLButtonElement>("#fp-csv")!
const style = document.createElement("style")
style.textContent = `:root { --up: oklch(0.53 0.15 155); --down: oklch(0.55 0.21 25); }
  @media (prefers-color-scheme: dark) { :root { --up: oklch(0.72 0.16 155); --down: oklch(0.7 0.18 25); } }${FP_CSS}`
document.head.append(style)

async function ask(type: string): Promise<unknown> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return await chrome.tabs.sendMessage(tab.id, { type })
  } catch {
    return null   // not a TradingView tab
  }
}
let shown = ""
async function refresh() {
  const r = (await ask("nselab-footprint")) as Reading | null
  const html = readingHtml(r, 12)
  if (html !== shown) live.innerHTML = shown = html
  csv.hidden = r?.state !== "ok"
}
csv.addEventListener("click", () => ask("nselab-footprint-csv"))
refresh()
setInterval(refresh, 1000)
