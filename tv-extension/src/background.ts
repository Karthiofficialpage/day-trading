/**
 * Keeps the extension current without touching your charts:
 *  - start.sh / start.bat rebuild it into this folder; every minute we compare build.json with the one we
 *    loaded with and reload the extension when it changed (Chrome reads an unpacked extension from disk);
 *  - after any install, update or reload, the new scripts go into the TradingView tabs that are already
 *    open (the new overlay replaces the old one), so no tab needs a refresh.
 */
const STAMP = "nselab-build"

async function buildId() {
  try {
    const r = await fetch(chrome.runtime.getURL("build.json"), { cache: "no-store" })
    return String((await r.json()).id)
  } catch {
    return null
  }
}

async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: "https://*.tradingview.com/*" })
  for (const t of tabs) {
    if (t.id == null) continue
    try {
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["bridge.js"] })
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["overlay.js"], world: "MAIN" })
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["paper.js", "footprint.js", "day.js"] })
    } catch { /* tab still loading or not scriptable */ }
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const id = await buildId()
  if (id) await chrome.storage.session.set({ [STAMP]: id })
  await injectIntoOpenTabs()
})

chrome.alarms.create("check-build", { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener(async (a: { name: string }) => {
  if (a.name !== "check-build") return
  const id = await buildId()
  const seen = (await chrome.storage.session.get(STAMP))[STAMP]
  if (!seen) {
    if (id) await chrome.storage.session.set({ [STAMP]: id })
    return
  }
  if (id && id !== seen) chrome.runtime.reload()
})

// Paper trading exports: CSV / JSON into Downloads/NSE Lab paper/ (the panel can't name a folder itself).
chrome.runtime.onMessage.addListener((m: { type?: string; text?: string; mime?: string; filename?: string; overwrite?: boolean }) => {
  if (m?.type !== "nselab-download" || typeof m.text !== "string" || !m.filename) return
  const bytes = new TextEncoder().encode(m.mime === "text/csv" ? "\ufeff" + m.text : m.text)   // BOM: Excel reads ₹ right
  let bin = ""
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  chrome.downloads.download({
    url: `data:${m.mime ?? "text/plain"};charset=utf-8;base64,${btoa(bin)}`,
    filename: m.filename.replace(/[^\w ./-]/g, "_"),
    conflictAction: m.overwrite ? "overwrite" : "uniquify",
    saveAs: false,
  })
})
