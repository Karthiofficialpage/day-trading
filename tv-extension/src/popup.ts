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
