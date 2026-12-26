/**
 * Draws our "Opening lines" setup on the chart: the opening combo, the starting line,
 * the level grid with its noise bands, and closes that break past a band (real moves).
 * Rules themselves come from the engine (engine/nselab/opening_lines.py).
 */
import type { Bar } from "@/lib/api"
import type { OpeningSetup, SrZone, StrategySignal, StrategyTrade, ToolboxSettings, ToolboxSettings as TS } from "@/lib/toolbox"

const DAY = 86400
const OPEN = 555 * 60 // 09:15
export const COMBO_TEXT: Record<string, string> = { green: "Green", red: "Red", doji: "Doji" }

export type LayerCtx = {
  bars: Bar[]
  toX: (time: number) => number | null
  toY: (price: number) => number | null
  w: number
  h: number
  col: (cssVar: string) => string
  /** The day being traded (chart epoch day); overlays reset to it. Default: the latest bar's day. */
  day?: number
}

export type Move = { time: number; close: number; up: boolean; level: number; k: number }

export const dayOf = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000 / DAY)

/** Which gap between levels a close sits in; null inside a noise band. Mirrors opening_lines.zone(). */
export function zone(close: number, start: number, step: number, band: number) {
  const x = close - start
  const k = Math.round(x / step)
  if (Math.abs(x - k * step) <= band) return null
  return Math.floor((x - band) / step)
}

/** Closes that move from one gap between levels to another, i.e. past a level's band. */
export function realMoves(bars: Bar[], start: number, step: number, band: number): Move[] {
  const spacing = bars.length > 1 ? bars[1].time - bars[0].time : 60
  const out: Move[] = []
  let prev: number | null | undefined
  for (const b of bars) {
    // a bar that closes before 09:17 is one of the opening candles that set the line
    if ((b.time % DAY) + spacing <= OPEN + 120) continue
    const z = zone(b.close, start, step, band)
    if (z == null) continue
    if (prev === undefined) {
      // first real close of the day: a move away from the starting line
      out.push({ time: b.time, close: b.close, up: z >= 0, k: z >= 0 ? z : z + 1, level: start + step * (z >= 0 ? z : z + 1) })
    } else if (prev !== null && z !== prev) {
      const up = z > prev
      const k = up ? z : z + 1
      out.push({ time: b.time, close: b.close, up, k, level: start + step * k })
    }
    prev = z
  }
  return out
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")
const fmt = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function label(x: number, y: number, text: string, fill: string, bg: string, anchor: "start" | "middle" | "end" = "start", size = 10) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-family="Inter, system-ui" text-anchor="${anchor}" fill="${fill}" paint-order="stroke" stroke="${bg}" stroke-width="3">${esc(text)}</text>`
}

export function renderOpeningLines(ctx: LayerCtx, setups: OpeningSetup[], opts: ToolboxSettings["opening"]) {
  if (!opts.enabled || !setups.length || !ctx.bars.length) return ""
  const { bars, toX, toY, w, col } = ctx
  const bg = col("--background")
  const lineCol = col("--level")          // 50-point levels and the starting line: solid yellow
  const bandCol = col("--band")           // ±band zone: blue-grey fill
  const bandLine = col("--band-line")     // ±band edges: dotted dark blue
  const gridCol = col("--muted-foreground")
  const byDay = new Map<number, Bar[]>()
  for (const b of bars) {
    const d = Math.floor(b.time / DAY)
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d)!.push(b)
  }
  const lastDay = ctx.day ?? Math.floor(bars[bars.length - 1].time / DAY)
  let out = ""
  for (const s of setups) {
    const d = dayOf(s.date)
    if (!opts.allDays && d !== lastDay) continue
    const db = byDay.get(d)
    if (!db?.length) continue
    const x0 = toX(db[0].time)
    if (x0 == null || x0 > w) continue
    const x1 = d === lastDay ? w : Math.min(w, toX(db[db.length - 1].time) ?? w)
    if (x1 < 0) continue

    // opening combo labels over the two opening candles
    if (opts.combo) {
      const c1 = db.find((b) => b.time % DAY === OPEN)
      const c2 = db.find((b) => b.time % DAY === OPEN + 60)
      const tone = (c: string) => (c === "green" ? col("--profit") : c === "red" ? col("--loss") : gridCol)
      if (c1 && c2) {
        for (const [bar, cd, n] of [[c1, s.first, "1"], [c2, s.second, "2"]] as const) {
          const x = toX(bar.time), y = toY(bar.high)
          if (x != null && y != null) out += label(x, y - 8, n, tone(cd.colour), bg, "middle", 11)
        }
      } else if (c1) {
        const x = toX(c1.time), y = toY(c1.high)
        if (x != null && y != null) out += label(x, y - 8, `${COMBO_TEXT[s.first.colour]} → ${COMBO_TEXT[s.second.colour]}`, tone(s.second.colour), bg)
      }
    }

    if (s.doji || s.start == null) {
      if (opts.doji) {
        const y = toY(db[0].open)
        if (y != null) {
          out += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="${gridCol}" stroke-width="1" stroke-dasharray="2 4"/>`
          out += label(x0 + 4, y - 6, "Doji opening · no starting line, no trades", gridCol, bg, "start", 11)
        }
      }
      continue
    }

    const start = s.start
    const step = Math.max(1, opts.step || 50)
    const band = Math.max(0, opts.bandPts || 0)
    let lo = Infinity, hi = -Infinity
    for (const b of db) {
      lo = Math.min(lo, b.low)
      hi = Math.max(hi, b.high)
    }
    const kMin = opts.levels ? Math.floor((lo - start) / step) - 1 : 0
    const kMax = opts.levels ? Math.ceil((hi - start) / step) + 1 : 0
    const width = Math.max(2, x1 - x0)
    const lx = Math.max(x0, 0) + 6 // labels sit at the left end of the lines

    for (let k = kMin; k <= kMax; k++) {
      if (k !== 0 && !opts.levels) continue
      if (k === 0 && !opts.startLine && !opts.band) continue
      const L = start + k * step
      const y = toY(L)
      if (y == null) continue
      if (opts.band && band > 0) {
        const yt = toY(L + band), yb = toY(L - band)
        if (yt != null && yb != null) {
          out += `<rect x="${x0}" y="${Math.min(yt, yb)}" width="${width}" height="${Math.abs(yb - yt)}" fill="${bandCol}" fill-opacity="0.14"/>`
          for (const yy of [yt, yb]) out += `<line x1="${x0}" x2="${x1}" y1="${yy}" y2="${yy}" stroke="${bandLine}" stroke-width="1" stroke-dasharray="2 3"/>`
          if (opts.bandLabels && Math.abs(yb - yt) >= 22) {
            out += label(lx + (k === 0 ? 190 : 100), Math.min(yt, yb) + 9, `+${band}`, bandLine, bg, "start", 8)
            out += label(lx + (k === 0 ? 190 : 100), Math.max(yt, yb) - 2, `−${band}`, bandLine, bg, "start", 8)
          }
        }
      }
      if (k === 0) {
        if (!opts.startLine) continue
        // the starting line: a yellow double line, so it stands out from the other levels
        for (const dy of [-1.75, 1.75]) out += `<line x1="${x0}" x2="${x1}" y1="${y + dy}" y2="${y + dy}" stroke="${lineCol}" stroke-width="1.25"/>`
        const how = s.source === "open" ? "day's open" : s.source === "low" ? "1st candle low" : "1st candle high"
        if (opts.labels) out += label(lx, y - 5, `Start ${fmt(L)} · ${how}`, lineCol, bg)
      } else {
        out += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="${lineCol}" stroke-width="1.25"/>`
        if (opts.labels) out += label(lx, y - 4, `${k > 0 ? "+" : "−"}${Math.abs(k * step)} · ${fmt(L)}`, lineCol, bg)
      }
    }

    // closes beyond a band: real moves past a level
    if (opts.moves) {
      for (const m of realMoves(db, start, step, band)) {
        const bar = db.find((b) => b.time === m.time)!
        const x = toX(m.time)
        const y = toY(m.up ? bar.low : bar.high)
        if (x == null || y == null || x < 0 || x > w) continue
        const c = m.up ? col("--profit") : col("--loss")
        const yy = m.up ? y + 6 : y - 6
        const tri = m.up ? `${x - 4},${yy + 7} ${x + 4},${yy + 7} ${x},${yy}` : `${x - 4},${yy - 7} ${x + 4},${yy - 7} ${x},${yy}`
        out += `<polygon points="${tri}" fill="${c}"/>`
        const tag = m.k === 0 ? "start" : `${m.k > 0 ? "+" : "−"}${Math.abs(m.k * step)}`
        out += label(x, m.up ? yy + 18 : yy - 10, tag, c, bg, "middle", 9)
      }
    }
  }
  return out
}

// ---------------- entry / exit layer ----------------

/** A boxed label like the chart's trade tags: "#11 +25.30". */
function box(x: number, y: number, text: string, color: string, bg: string, key?: string, on = false) {
  const w = text.length * 6.6 + 12
  const hit = key ? ` data-layer="${esc(key)}" pointer-events="all" style="cursor:pointer"` : ""
  return `<rect x="${x}" y="${y - 12}" width="${w}" height="17" rx="4" fill="${on ? color : bg}" stroke="${color}" stroke-width="${on ? 2 : 1.25}"${hit}/>` +
    `<text x="${x + 6}" y="${y + 0.5}" font-size="10.5" font-family="ui-monospace, SFMono-Regular, monospace" fill="${on ? bg : color}" pointer-events="none">${esc(text)}</text>`
}

/** Trade number within its day (#1, #2 ...), keyed by entry time. */
export function tradeNumbers(trades: StrategyTrade[]) {
  const out = new Map<string, number>()
  const perDay = new Map<number, number>()
  for (const t of [...trades].sort((x, y) => x.entry_chart - y.entry_chart)) {
    const d = Math.floor(t.entry_chart / DAY)
    perDay.set(d, (perDay.get(d) ?? 0) + 1)
    out.set(t.entry_ts, perDay.get(d)!)
  }
  return out
}

/** Target (green) and stop (red) zones for each trade, entry/exit marks and the result in points. */
export function renderTrades(ctx: LayerCtx, trades: StrategyTrade[], signals: StrategySignal[], opts: TS["trade"], lastDayOnly: boolean, selected?: string | null) {
  const { bars, toX, toY, w, col } = ctx
  if (!bars.length) return ""
  const bg = col("--background")
  const up = col("--profit"), dn = col("--loss")
  const lastDay = ctx.day ?? Math.floor(bars[bars.length - 1].time / DAY)
  const lastTime = bars[bars.length - 1].time
  const visible = (t: number) => !lastDayOnly || Math.floor(t / DAY) === lastDay
  let out = ""
  const nums = tradeNumbers(trades)
  const fg = col("--foreground")
  const muted = col("--muted-foreground")
  const tf = Math.max(1, opts.timeframe) * 60
  const spacing = bars.length > 1 ? bars[1].time - bars[0].time : 60
  const bx0 = toX(bars[0].time), bx1 = bars.length > 1 ? toX(bars[1].time) : null
  const half = bx0 != null && bx1 != null ? Math.max(2, Math.abs(bx1 - bx0) * 0.42) : 4
  // the trade each signal opened (its MARKET order filled at the next candle's open)
  const bySignal = new Map<string, StrategyTrade>()
  for (const t of trades) if (t.signal_ts) bySignal.set(t.signal_ts, t)
  for (const t of trades) {
    if (!visible(t.entry_chart)) continue
    const x0 = toX(t.entry_chart)
    const open = t.exit_reason === "open" || t.exit_chart == null
    const endT = open ? lastTime : t.exit_chart!
    const x1 = open ? toX(lastTime) ?? w : toX(t.exit_chart!) ?? w
    if (x0 == null || x0 > w || x1 < 0) continue
    const width = Math.max(4, x1 - x0)
    const ye = toY(t.entry_price)
    const ys = toY(t.stop)
    const yt = t.target != null ? toY(t.target) : null
    if (ye == null || ys == null) continue
    const long = t.direction === "LONG"
    const res = open ? fg : t.points >= 0 ? up : dn
    if (opts.zones) {
      if (yt != null) out += `<rect x="${x0}" y="${Math.min(ye, yt)}" width="${width}" height="${Math.abs(yt - ye)}" fill="${up}" fill-opacity="0.12"/>`
      // the take-profit LIMIT, a couple of points before the target level
      const yk = t.take != null && t.take !== t.target ? toY(t.take) : null
      if (yk != null) out += `<line x1="${x0}" x2="${x0 + width}" y1="${yk}" y2="${yk}" stroke="${up}" stroke-width="1" stroke-dasharray="1 2"/>`
      // ladder: each time the take profit was reached, the stop moved up to it
      for (const st of t.ladder_steps ?? []) {
        const xs = toX(st.time_chart), yl = toY(st.stop)
        if (xs == null || yl == null) continue
        out += `<line x1="${xs}" x2="${x1}" y1="${yl}" y2="${yl}" stroke="${up}" stroke-width="1.5"/>`
        out += `<circle cx="${xs}" cy="${yl}" r="2.5" fill="${up}"/>`
        out += label(xs + 3, yl + (long ? 11 : -4), `SL → ${st.stop.toFixed(1)}`, up, bg, "start", 9)
      }
      out += `<rect x="${x0}" y="${Math.min(ye, ys)}" width="${width}" height="${Math.abs(ys - ye)}" fill="${dn}" fill-opacity="0.10"/>`
      // the waiting window of a points stop, and the candle that decides
      if (opts.stop === "points" && opts.waitCandles > 0) {
        const checkT = t.entry_chart + (opts.waitCandles - 1) * tf
        const xc = toX(checkT)
        if (xc != null && checkT <= endT) {
          out += `<rect x="${x0}" y="${Math.min(ye, ys) - 2}" width="${Math.max(2, xc - x0)}" height="${Math.abs(ys - ye) + 4}" fill="${muted}" fill-opacity="0.08"/>`
          out += `<line x1="${xc}" x2="${xc}" y1="${Math.min(ye, ys, yt ?? ye) - 4}" y2="${Math.max(ye, ys, yt ?? ye) + 4}" stroke="${muted}" stroke-dasharray="2 2"/>`
          out += label(xc + 3, Math.max(ye, ys) + 12, `${opts.waitCandles}-candle check`, muted, bg, "start", 9)
        }
      }
    }
    if (opts.paths) {
      // planned: straight from the entry to the target
      if (yt != null) out += `<line x1="${x0}" y1="${ye}" x2="${x1}" y2="${yt}" stroke="${fg}" stroke-opacity="0.35" stroke-width="1.25" stroke-dasharray="5 4"/>`
      // actual: the closes the market printed while we were in the trade
      const pts: string[] = [`${x0},${ye}`]
      for (const b of bars) {
        if (b.time <= t.entry_chart || b.time >= endT) continue
        const x = toX(b.time), y = toY(b.close)
        if (x != null && y != null) pts.push(`${x},${y}`)
      }
      const yx = toY(open ? bars[bars.length - 1].close : t.exit_price)
      if (yx != null) pts.push(`${x1},${yx}`)
      out += `<polyline points="${pts.join(" ")}" fill="none" stroke="${res}" stroke-width="${selected === t.entry_ts ? 3 : 1.75}" stroke-linejoin="round"/>`
      out += `<circle cx="${x0}" cy="${ye}" r="4" fill="${long ? col("--buy") : col("--sell")}" stroke="${bg}" stroke-width="1.5"/>`
      if (yx != null) out += `<circle cx="${x1}" cy="${yx}" r="3.5" fill="${bg}" stroke="${res}" stroke-width="2"/>`
    } else if (opts.zones) {
      out += `<line x1="${x0}" x2="${x0 + width}" y1="${ye}" y2="${ye}" stroke="${fg}" stroke-opacity="0.55" stroke-width="1"/>`
    }
    if (opts.zones || opts.paths) {
      const n = nums.get(t.entry_ts) ?? 0
      const text = open ? `#${n} ${long ? "▲" : "▼"} running` : `#${n} ${t.points > 0 ? "+" : ""}${t.points.toFixed(2)}`
      const ly = long ? Math.max(ye, ys) + 20 : Math.min(ye, ys) - 10
      out += box(Math.max(x0 - 8, 2), ly, text, res, bg, `trade:${t.entry_ts}`, selected === t.entry_ts)
      if (!open) out += label(Math.max(x0 - 8, 2), ly + (long ? 13 : -16), t.exit_reason.replace("OL ", ""), muted, bg, "start", 9)
    }
  }
  for (const s of signals) {
    if (!visible(s.time_chart) || s.time_chart > lastTime) continue
    const skipped = s.status !== "entered"
    if (skipped && !opts.skipped) continue
    const isVa = s.rule.startsWith("V")
    if (!skipped && !(isVa ? opts.va : opts.e1)) continue
    if (skipped && isVa && !opts.va) continue
    const buy = s.side === "BUY"
    const c = skipped ? col("--muted-foreground") : buy ? col("--buy") : col("--sell")
    // an entered signal is drawn where the order filled: the next candle's open
    const tr = skipped ? undefined : bySignal.get(s.closed_at)
    const x = toX(tr ? tr.entry_chart : s.time_chart)
    const y = toY(tr ? tr.entry_price : s.close)
    if (x == null || y == null || x < 0 || x > w) continue
    if (tr && opts.reasons) out += entryReason(ctx, s, tr, x, y, half, spacing, c, bg)
    const yy = tr ? y : buy ? y + 14 : y - 14
    if (!tr || !opts.paths) out += `<circle cx="${x}" cy="${yy}" r="${skipped ? 3 : 4}" fill="${skipped ? bg : c}" stroke="${c}" stroke-width="1.5"/>`
    // prediction result: ✓ target first, ✗ stop first, ○ neither by square-off, … still running
    const res = opts.outcomes && s.outcome
      ? s.outcome === "right" ? { g: "✓", c: up } : s.outcome === "wrong" ? { g: "✗", c: dn } : s.outcome === "open" ? { g: "○", c: col("--muted-foreground") } : { g: "…", c: col("--muted-foreground") }
      : null
    const tail = res ? ` ${res.g} ${s.outcome === "pending" ? "" : `${(s.outcome_points ?? 0) > 0 ? "+" : ""}${(s.outcome_points ?? 0).toFixed(1)}`}` : ""
    if (skipped) out += label(x + 6, yy + 3, `${s.rule} ${buy ? "▲" : "▼"} skipped: ${s.reason ?? s.status}${tail}`, res && !skipped ? res.c : c, bg, "start", 9)
    else {
      // the entry point label sits on the far side from the trade's result box
      const ly = tr ? (buy ? yy - 9 : yy + 16) : buy ? yy + 14 : yy - 8
      out += label(x + (tr ? 6 : 0), ly, tr ? `${s.rule} ${buy ? "▲" : "▼"} in ${fmt(tr.entry_price)}` : `${s.rule} ${buy ? "▲" : "▼"} ${fmt(s.level)}`, c, bg, tr ? "start" : "middle", 9)
      if (res) out += label(x + (tr ? 6 : 0), tr ? (buy ? ly - 11 : ly + 12) : buy ? yy + 25 : yy - 19, tail.trim(), res.c, bg, tr ? "start" : "middle", 10)
    }
    // where the prediction was settled
    if (res && s.resolved_chart && (s.outcome === "right" || s.outcome === "wrong")) {
      const rx = toX(s.resolved_chart)
      const ry = toY(s.outcome === "right" ? (s.take ?? s.target ?? s.close) : s.stop)
      if (rx != null && ry != null && rx >= 0 && rx <= w) {
        out += `<line x1="${x}" y1="${yy}" x2="${rx}" y2="${ry}" stroke="${res.c}" stroke-width="1" stroke-dasharray="2 3" stroke-opacity="${skipped ? 0.5 : 0.9}"/>`
        out += label(rx, ry + (s.outcome === "right" === buy ? -5 : 12), res.g, res.c, bg, "middle", 11)
      }
    }
  }
  return out
}

/** Why the entry was taken: the trigger candle boxed, the level it crossed and the band its close had to clear,
 *  and an arrow to the next candle's open where the MARKET order filled. */
function entryReason(ctx: LayerCtx, s: StrategySignal, t: StrategyTrade, xe: number, ye: number, half: number, spacing: number, c: string, bg: string) {
  const { bars, toX, toY } = ctx
  // the trigger candle's length (1m, 5m ...): from its start to its close, in the chart's own clock
  const len = Math.max(60, (Date.parse(s.closed_at) - Date.parse(s.time)) / 1000)
  const cs = bars.filter((b) => b.time >= s.time_chart && b.time + spacing <= s.time_chart + Math.max(len, spacing))
  if (!cs.length) return ""
  const hi = Math.max(...cs.map((b) => b.high)), lo = Math.min(...cs.map((b) => b.low))
  const xa = toX(cs[0].time), xb = toX(cs[cs.length - 1].time)
  const yh = toY(hi), yl = toY(lo), yL = toY(s.level), yc = toY(s.close)
  if (xa == null || xb == null || yh == null || yl == null || yL == null || yc == null) return ""
  const buy = s.side === "BUY"
  let out = ""
  // the trigger candle
  out += `<rect x="${xa - half - 3}" y="${yh - 3}" width="${xb - xa + 2 * half + 6}" height="${yl - yh + 6}" rx="3" fill="none" stroke="${c}" stroke-width="1.25" stroke-dasharray="3 2"/>`
  // the level it crossed, and how far its close got past it
  out += `<line x1="${xa - half - 10}" x2="${xe}" y1="${yL}" y2="${yL}" stroke="${c}" stroke-width="1.5" stroke-opacity="0.8"/>`
  const xr = xb + half + 4
  out += `<line x1="${xr}" x2="${xr}" y1="${yL}" y2="${yc}" stroke="${c}" stroke-width="2"/>`
  out += `<line x1="${xr - 3}" x2="${xr + 3}" y1="${yc}" y2="${yc}" stroke="${c}" stroke-width="2"/>`
  // close -> next open: where the order filled
  if (xe > xr + 4) out += `<line x1="${xr + 2}" y1="${yc}" x2="${xe - 5}" y2="${ye}" stroke="${c}" stroke-width="1" stroke-dasharray="2 2"/>`
  const why = s.why ?? `closed past ${fmt(s.level)}`
  const ly = buy ? yh - 8 : yl + 15
  out += label(xa - half - 4, ly, `${s.rule} · ${why} → ${buy ? "buy" : "sell"} next open`, c, bg, "end", 9)
  return out
}

/** Resistance / support zones (R1–R5): a box from the 1st occurrence to where it ended, a dot per occurrence. */
export function renderSrZones(ctx: LayerCtx, zones: SrZone[] | undefined, lastDayOnly: boolean) {
  if (!zones?.length || !ctx.bars.length) return ""
  const { toX, toY, col, bars } = ctx
  const lastDay = ctx.day ?? Math.floor(bars[bars.length - 1].time / DAY)
  let out = ""
  for (const z of zones) {
    if (lastDayOnly && Math.floor(z.start_chart / DAY) !== lastDay) continue
    const x0 = toX(z.start_chart), x1 = toX(z.until_chart) ?? ctx.w
    const yt = toY(z.top), yb = toY(z.bottom)
    if (x0 == null || yt == null || yb == null) continue
    const c = col(z.kind === "resistance" ? "--loss" : "--profit")
    const y = Math.min(yt, yb), h = Math.max(2, Math.abs(yb - yt))
    out += `<rect x="${x0}" y="${y}" width="${Math.max(2, x1 - x0)}" height="${h}" fill="${c}" fill-opacity="0.13" stroke="${c}" stroke-opacity="0.6" stroke-dasharray="4 3"/>`
    const tag = `${z.kind === "resistance" ? "R" : "S"} ${z.end === "third" ? "3rd push" : z.end === "broken" ? "broken" : `${z.occurrences.length}×`}`
    out += `<text x="${x0 + 3}" y="${z.kind === "resistance" ? y - 3 : y + h + 11}" font-size="10" fill="${c}">${tag}</text>`
    for (const o of z.occurrences) {
      const ox = toX(o.time_chart), oy = toY(o.price)
      if (ox != null && oy != null) out += `<circle cx="${ox}" cy="${oy}" r="3" fill="${c}"/><text x="${ox + 4}" y="${oy + (z.kind === "resistance" ? -4 : 11)}" font-size="9" fill="${c}">${o.n}</text>`
    }
  }
  return out
}
