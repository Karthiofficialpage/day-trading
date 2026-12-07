/**
 * Content script in the extension's own world: hands the popup's settings to the overlay, which runs in
 * the page's world (where TradingView's chart objects live) and cannot read chrome.storage itself.
 */
import { DEFAULTS, STORAGE_KEY, type Settings } from "./settings"

let current: Settings = { ...DEFAULTS }

// after the extension reloads, this copy is orphaned and a fresh one takes over: stay quiet
const send = () => chrome.runtime?.id && window.postMessage({ source: "nselab-ext", settings: current }, "*")

chrome.storage.local.get(STORAGE_KEY).then((v: Record<string, Partial<Settings> | undefined>) => {
  current = { ...DEFAULTS, ...(v[STORAGE_KEY] ?? {}) }
  send()
})
chrome.storage.onChanged.addListener((changes: Record<string, { newValue?: Partial<Settings> }>, area: string) => {
  if (area !== "local" || !changes[STORAGE_KEY]) return
  current = { ...DEFAULTS, ...(changes[STORAGE_KEY].newValue ?? {}) }
  send()
})
// the overlay asks when it starts (it may load after the first send)
window.addEventListener("message", (e) => {
  if (e.source === window && e.data?.source === "nselab-page" && e.data.want === "settings") send()
})
