/** "How to read this", shared by the paper trading and Day results panels. */
import { fmtInr, type Prefs } from "./model"

export function guideHtml(m: Partial<Pick<Prefs, "premium" | "delta">>) {
  const premium = m.premium ?? 100, delta = m.delta ?? 0.5
  const row = (b: string, t: string) => `<p style="margin:0 0 7px"><b>${b}</b><br>${t}</p>`
  return `<details><summary class="muted">How to read these numbers</summary><div class="small muted" style="margin-top:7px">
    ${row("NIFTY points", "The full move on the chart from entry to exit. + means it went your way, − means against you. For a PE, NIFTY falling is +.")}
    ${row("Option points", `How much the option's own price changed: exit price − entry price. On an index or futures chart the real option price isn't known, so it is estimated: every option starts at ₹${fmtInr(premium, 0)} and moves ${delta} for each NIFTY point.`)}
    ${row("Example", `You buy a PE and NIFTY falls 20 points: NIFTY +20, option +${fmtInr(20 * delta)}, so its price goes ₹${fmtInr(premium)} → ₹${fmtInr(premium + 20 * delta)}.`)}
    ${row("₹ result", "Option points × quantity, minus brokerage and taxes. A small gain in points can still be a loss in ₹.")}
    ${row("Target and stop", "The chart price of each, and how many NIFTY points that is from your entry.")}
    ${row("To match Zerodha", "Open the option's own chart. Prices and points there are the option's real ones, not an estimate.")}
  </div></details>`
}
