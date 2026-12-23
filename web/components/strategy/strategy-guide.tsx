"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowRight, FlaskConical } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { setToolbox, useToolbox, type ToolboxSettings } from "@/lib/toolbox"

type Toggle = { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }
type RuleDef = { id: string; title: string; body: React.ReactNode; added?: string; version?: string; toggle?: Toggle }

/** One rule: ID chip, name, what it does, when it was added, its version and switch. */
function Rule({ r }: { r: RuleDef }) {
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemMedia>
        <Badge variant="secondary" className="h-6 min-w-9 rounded-full font-mono text-xs">{r.id}</Badge>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="text-sm">{r.title}</ItemTitle>
        <ItemDescription className="line-clamp-none text-pretty">{r.body}</ItemDescription>
      </ItemContent>
      {(r.added || r.version || r.toggle) && (
        <ItemActions className="flex-col items-end gap-1.5 self-start">
          <div className="flex items-center gap-2">
            {r.version && <Badge variant="outline" className="font-mono">{r.version}</Badge>}
            {r.toggle && <Switch checked={r.toggle.on} onCheckedChange={r.toggle.onChange} disabled={r.toggle.disabled} aria-label={r.title} />}
          </div>
          {r.added && <span className="text-muted-foreground text-[0.6875rem] whitespace-nowrap">Added {r.added}</span>}
        </ItemActions>
      )}
    </Item>
  )
}

function Rules({ rules, cols = 1 }: { rules: RuleDef[]; cols?: 1 | 2 | 3 }) {
  return (
    <ItemGroup className={cn("grid items-stretch gap-2.5", cols === 2 && "lg:grid-cols-2", cols === 3 && "lg:grid-cols-2 xl:grid-cols-3")}>
      {rules.map((r) => <Rule key={r.id} r={r} />)}
    </ItemGroup>
  )
}

function Section({ title, description, rules, cols, footer }: { title: string; description: string; rules: RuleDef[]; cols?: 1 | 2 | 3; footer?: React.ReactNode }) {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="px-4">
        <Rules rules={rules} cols={cols} />
      </CardContent>
      {footer && <CardFooter className="border-t px-4 [.border-t]:pt-3">{footer}</CardFooter>}
    </Card>
  )
}

const ADDED_SETUP = "5 Dec 2026"
const ADDED_E1 = "28 Nov 2026"

/** The strategy guide: every rule, the order they apply in, and how a trade is filled and counted. */
export function StrategyGuide() {
  const box = useToolbox()
  const o = box.opening, t = box.trade
  const op = (k: keyof ToolboxSettings["opening"]) => (v: boolean) => setToolbox("opening", { [k]: v })
  const tr = (k: keyof ToolboxSettings["trade"]) => (v: boolean) => setToolbox("trade", { [k]: v })
  const [tab, setTab] = React.useState("setup")
  const off = !o.enabled
  const { step, bandPts: band } = o
  const crossText = t.cross === "open" || t.cross === "open_or_move" ? "opened on the other side of it" : t.cross === "wick" ? "had a wick on the other side of it" : "came after a close on the other side of it"

  const setup: RuleDef[] = [
    { id: "S1", title: "Opening combo", added: ADDED_SETUP, version: "v1", toggle: { on: o.combo, onChange: op("combo"), disabled: off },
      body: "Look at the first two 1-minute candles (09:15 and 09:16) and note their colours: green if it closed above its open, red if below." },
    { id: "S2", title: "Starting line", added: ADDED_SETUP, version: "v1", toggle: { on: o.startLine, onChange: op("startLine"), disabled: off },
      body: "Taken from the 1st candle. 2nd candle green (Red → Green, Green → Green): the 1st candle's low. 2nd candle red (Green → Red, Red → Red): the 1st candle's high." },
    { id: "S3", title: "Doji opening", added: ADDED_SETUP, version: "v1", toggle: { on: o.doji, onChange: op("doji"), disabled: off },
      body: "If either opening candle is a doji (open = close) there is no starting line and no trades that day." },
  ]
  const levels: RuleDef[] = [
    { id: "L1", title: `A level every ${step} points`, added: ADDED_SETUP, version: "v1", toggle: { on: o.levels, onChange: op("levels"), disabled: off },
      body: `From the starting line, a level every ${step} points above and below it for the whole day. Labels sit at the left end of each line.` },
    { id: "L2", title: `±${band}-point range`, added: ADDED_SETUP, version: "v1", toggle: { on: o.band, onChange: op("band"), disabled: off },
      body: `Around every level, a range ${band} points above and ${band} below. A close beyond it is a real move past the level; inside it is noise.` },
  ]
  const entry: RuleDef[] = [
    { id: "E1", title: `${band}-point close past a level`, added: ADDED_E1, version: t.cross === "open_or_move" || t.cross === "move" ? "v2" : "v1", toggle: { on: t.e1, onChange: tr("e1"), disabled: off },
      body: <>Bet <b>down</b> when a red candle closes {band}+ points below a level. Bet <b>up</b> when a green candle closes {band}+ points above a level. {t.cross === "move" ? <> The level may have been crossed by an earlier candle: the close only has to leave the band on the far side from the last real close (a real move, the ▲/▼ marks).</> : <> The close must cross that line on this candle: the candle {crossText}.{t.cross === "open_or_move" && <> v2 (5 Dec 2026): a real move also counts, when an earlier candle did the crossing and this close is the first to leave the band on the far side (the ▲/▼ marks).</>}</>} If it crossed several levels, the furthest one counts.</> },
  ]
  const ADDED_VA = "5 Dec 2026"
  const vaTgt = t.vaTarget === "poc" ? "the point of control" : `the next ${step}-point level`
  const value: RuleDef[] = [
    { id: "P1", title: "Profile and value area", added: ADDED_VA, version: "v1", toggle: { on: t.vaLines, onChange: tr("vaLines"), disabled: off },
      body: <>Every price row counts how long the market traded there ({t.vaBucket}-point rows, one count per 1-minute candle that covered it). NIFTY index data has no volume, so time stands in for it, as in Market Profile. Long rows are prices the market accepted; thin rows it rejected and ran through. The longest row is the <b>point of control</b> (POC), the fairest price; the {t.vaPct}% of the profile around it is the <b>value area</b>, from VAL (bottom) to VAH (top). {t.vaMode === "prev_day" ? "Today trades against yesterday's profile." : "Today trades against its own developing profile, from 10:15."}</> },
    { id: "V1", title: "Rejection wick at VAL: buy", added: ADDED_VA, version: "v1", toggle: { on: t.va && t.vaReject, onChange: (v) => setToolbox("trade", v ? { va: true, vaReject: true } : { vaReject: false }), disabled: off },
      body: <>Price drops to VAL. We don&apos;t buy the first touch: we wait for a {t.vaTimeframe}-minute candle whose wick went below VAL and that <b>closed back inside value</b>. Buy at market; stop {t.vaStopBuffer} points under the wick; target {vaTgt}.</> },
    { id: "V2", title: "Rejection wick at VAH: sell", added: ADDED_VA, version: "v1", toggle: { on: t.va && t.vaReject, onChange: (v) => setToolbox("trade", v ? { va: true, vaReject: true } : { vaReject: false }), disabled: off },
      body: <>The mirror at the top: a wick above VAH and a close back inside value. Sell; stop {t.vaStopBuffer} points above the wick; target {vaTgt}.</> },
    { id: "V3", title: "Acceptance: the edge flips", added: ADDED_VA, version: "v1", toggle: { on: t.va && t.vaAccept, onChange: (v) => setToolbox("trade", v ? { va: true, vaAccept: true } : { vaAccept: false }), disabled: off },
      body: <>{t.vaHold} {t.vaTimeframe}-minute closes in a row outside value is acceptance: value moves with price. Above VAH, the old VAH becomes support and V1&apos;s rule trades from it: a wick back to it that closes above it is a buy, stop under the wick, target the next {step}-point level. Below VAL it flips to resistance and sells.</> },
    { id: "V4", title: "Failed breakout: back to the other side", added: ADDED_VA, version: "v1", toggle: { on: t.va && t.vaFailed, onChange: (v) => setToolbox("trade", v ? { va: true, vaFailed: true } : { vaFailed: false }), disabled: off },
      body: <>Price closes outside value but can&apos;t hold: the next close is back inside. That&apos;s rejection and it often runs to the other side. Trade back in; stop {t.vaStopBuffer} points past the poke&apos;s extreme; target {t.vaTarget === "poc" ? "the other edge of value" : `the next ${step}-point level`}.</> },
    { id: "V0", title: "A level alone is never a trade", version: "v1",
      body: "VAH, VAL and POC only mark where to look; acceptance or rejection decides. These rules don't need the starting line, use the same rule order (G2–G5) and share one position with E1. On a doji day the level target falls back to round 50s." },
  ]
  const exit: RuleDef[] = [
    { id: "X1", title: "Target: the next level", added: ADDED_E1, version: "v1",
      body: `Up trade past level L: target L + ${step}. Down trade: L − ${step}. Placed as a LIMIT order as soon as the entry fills, ${t.targetGap ? `${t.targetGap} points before the line (L + ${step - t.targetGap} up), so a wick that nearly reaches it still fills` : "right at the line"}.` },
    { id: "X10", title: `Stop loss: the signal candle's close ± ${t.stopOffset}`, added: "5 Dec 2026", version: "v2",
      toggle: { on: t.stop === "signal_close", onChange: (v) => setToolbox("trade", { stop: v ? "signal_close" : "signal_candle" }), disabled: off },
      body: t.stopOn === "touch"
        ? `The stop is ${t.stopOffset} points past the close of the candle that gave the signal: below it for a buy, above it for a sell. It rests with the broker as an SL-M, so we are out at about that price the moment price trades there. Signal results are graded the same way.`
        : `The stop is ${t.stopOffset} points past the close of the candle that gave the signal. We get out at market after a candle closes past it, and signal results are graded at that close.` },
    { id: "X9", title: "Stop loss: the deciding candle's low / high", added: "5 Dec 2026", version: "v1",
      toggle: { on: t.stop === "signal_candle", onChange: (v) => setToolbox("trade", { stop: v ? "signal_candle" : "signal_close" }), disabled: off },
      body: `A buy's stop is the low of the candle that decided the entry, a sell's its high${t.stopMax ? `, but never more than ${t.stopMax} points from the fill` : ""}. The default: in the 2026 backtest it beat a stop at the close ± 10 and a stop on a candle close, and the 25-point cap lost slightly more. It goes in with the entry as ${t.stopOrder === "SL" ? "an SL order" : "an SL-M order"}, so the broker exits the moment price trades into it. Signal results are graded the same way.` },
    { id: "X2", title: "Stop loss: the opposite level", added: ADDED_E1, version: "v1", toggle: { on: t.stop === "opposite_level", onChange: (v) => setToolbox("trade", { stop: v ? "opposite_level" : "signal_close" }), disabled: off },
      body: `Up trade past L: stop L − ${step}. Down trade: L + ${step}. Placed at the same time as ${t.stopOrder === "SL" ? "an SL order with a 5-point limit" : "an SL-M order"}.` },
    { id: "X6", title: `Stop loss: ${t.stopPts} points, after a ${t.waitCandles}-candle wait`, added: "5 Dec 2026", version: "v1",
      toggle: { on: t.stop === "points", onChange: (v) => setToolbox("trade", { stop: v ? "points" : "opposite_level" }), disabled: off },
      body: <>The stop is {t.stopPts} points from where we entered. For the first {t.waitCandles} candles (the entry candle counts) it is not used, so a quick dip doesn&apos;t shake us out{t.hardStop === "opposite_level" ? "; only the opposite level protects us meanwhile" : ""}. At candle {t.waitCandles}&apos;s close we assess: if it is {t.check === "past_stop" ? `past the ${t.stopPts}-point stop` : "not in profit"}, we exit at the next open. Otherwise the {t.stopPts}-point stop goes in as a stop order and the trade runs to the target.</> },
    { id: "X7", title: "Target on a close", added: "5 Dec 2026", version: "v1",
      toggle: { on: t.targetFill === "close", onChange: (v) => setToolbox("trade", { targetFill: v ? "close" : "touch" }), disabled: off },
      body: `Off: the target is a LIMIT order that fills when a wick touches the ${step}-point line. On: we wait for a candle to close at or past it, then exit at the next open.` },
    { id: "X8", title: "Next candle must not close against us", added: "5 Dec 2026", version: "v1",
      toggle: { on: t.nextClose, onChange: tr("nextClose"), disabled: off },
      body: "The first candle after the entry, on the trade's own candle size (5 minutes for a 5-minute trade), is checked at its close. A long exits if it closes lower than the signal candle's close, a short if it closes higher. The exit is a market order at the next open." },
    { id: "X3", title: "One cancels the other", version: "v1", body: "Target and stop are linked: when one fills, the other is cancelled straight away." },
    { id: "X4", title: "Stop first when a candle touches both", version: "v1",
      body: "A 1-minute candle can't tell which came first, so the stop is assumed. This keeps results on the safe side." },
    { id: "X5", title: "Square-off at 15:20", version: "v1", body: "MIS positions still open at 15:20 are closed at market, like Zerodha's auto square-off." },
  ]
  const gates: RuleDef[] = [
    { id: "G1", title: "Setup gate", body: "No starting line (doji opening, or the opening candles haven't closed yet): no trades." },
    { id: "G2", title: "Time gate", body: `Entries only from 09:17 until ${t.entryUntil}. Signals outside that window are skipped.` },
    { id: "G3", title: t.parallel ? "Parallel trades" : "One position at a time", added: t.parallel ? "5 Dec 2026" : undefined,
      toggle: { on: t.parallel, onChange: tr("parallel"), disabled: off },
      body: t.parallel
        ? `A new signal opens another trade while one is running, ${t.maxOpen ? `up to ${t.maxOpen} at once` : "with no limit"}. Each has its own target and stop orders, linked only to each other. With options, a CE and a PE can't run together, so an opposite signal is skipped.`
        : `A same-direction signal while in a trade is skipped. An opposite signal is ${t.onOpposite === "ignore" ? "ignored" : t.onOpposite === "exit" ? "used to exit the trade" : "used to exit and reverse"}.` },
    { id: "G4", title: "Day limit", toggle: { on: t.dayLimit, onChange: tr("dayLimit"), disabled: off },
      body: t.dayLimit ? `At most ${t.maxTrades} entries a day.` : `Off: no limit on entries a day. Switch on to stop after ${t.maxTrades}.` },
    { id: "G5", title: "No room", toggle: { on: t.noRoom, onChange: tr("noRoom"), disabled: off },
      body: "Skip a signal whose close is already at or past its target (or stop): that trade would start finished." },
    { id: "G6", title: "Not inside the target's zone", added: "5 Dec 2026", toggle: { on: t.nearTarget, onChange: tr("nearTarget"), disabled: off },
      body: `E1: skip when the signal close is already within ${band} points of the target level (inside its ±${band} band). Up past L, entries only while the close is below L + ${step - band}.` },
  ]
  const execution: RuleDef[] = [
    { id: "K1", title: "Signal on the candle's close",
      body: "Entry is decided at the close. But the close is only known once the candle has ended, so no real order can fill at that exact price." },
    { id: "K2", title: `Entry: market order, ${t.fill === "next_open" ? "next candle's open" : "signal close (ideal)"}`,
      body: "Like an algo on the Kite Connect API: place_order(MARKET) the moment the candle closes. It fills at the next candle's open plus 0.01% slippage. \"Signal close\" in Rule settings shows the ideal price for comparison." },
    { id: "K3", title: "Exits: resting LIMIT and SL-M orders",
      body: "The target fills at its price, or better if the market opens past it. The stop triggers when price touches it and fills at the trigger, or at the open if the market gaps past it." },
    { id: "K4", title: "Points and rupees",
      body: `Points = exit − entry for up trades, entry − exit for down trades, on the fill prices. ₹ = points × quantity (${t.lots} lot${t.lots > 1 ? "s" : ""} × 65) − charges: brokerage (₹20 or 0.03% an order), STT on the sell side, exchange charges, SEBI fee, stamp duty and GST.` },
  ]

  const ADDED_FT = "5 Dec 2026"
  const ftFilters: RuleDef[] = [
    { id: "E2", title: "Entry window", added: ADDED_FT, version: "FT",
      body: <>The E1 close must be {t.entryMin || band} to {t.entryMax || "any"} points past the level{t.entryMax ? "" : " (set a cap in Rule settings; their v2 used 20)"}. Closes that barely cross, or that ran too far at once, are skipped. Their E2 and E8.</> },
    { id: "E4", title: "Opening watch", added: ADDED_FT, version: "FT",
      body: `No entries before ${t.entryFrom}. The open is only watched: do prices respect the levels? Zones keep counting meanwhile. Their default was 30 minutes (09:45).` },
    { id: "E5", title: "Fair value gap", added: ADDED_FT, version: "FT", toggle: { on: t.fvg, onChange: tr("fvg"), disabled: off },
      body: "E1 needs a gap the trade's way on the signal candle or the 2 before: for a buy, a candle's low at least 3 points above the high two candles earlier (mirror for a sell)." },
    { id: "E6", title: "Wait after a stop", added: ADDED_FT, version: "FT", toggle: { on: t.failWait, onChange: tr("failWait"), disabled: off },
      body: `After a stopped trade, no entries until price touches a line ${step} points either side of its level.` },
    { id: "E7", title: "With the day", added: ADDED_FT, version: "FT", toggle: { on: t.trend, onChange: tr("trend"), disabled: off },
      body: "Buys only while the close is above the 09:15 open, sells only below it." },
    { id: "E10", title: "Next candle decides", added: ADDED_FT, version: "FT",
      toggle: { on: t.confirm !== "off", onChange: (v) => setToolbox("trade", { confirm: v ? "same" : "off" }), disabled: off },
      body: t.confirm === "follow"
        ? "Follow: we enter on the next candle's close, the way it closed. Against the signal, it's a bet back to the broken level, stopped at the next level the other way."
        : "Same: the signal waits a candle; we enter only if the next candle closes the same colour. A doji or the other colour skips it." },
    { id: "E11", title: "A level that paid waits for a retest", added: ADDED_FT, version: "FT", toggle: { on: t.rearm, onChange: tr("rearm"), disabled: off },
      body: "Once an E1 trade reaches its target, the same level and side is skipped until a later candle touches that level again." },
    { id: "E3", title: "Not on the exit candle", added: ADDED_FT, version: "FT", toggle: { on: t.exitWait, onChange: tr("exitWait"), disabled: off },
      body: "No new entry on the candle where a resting target or stop just filled." },
    { id: "E12", title: "Minimum reward", added: ADDED_FT, version: "FT",
      body: t.minReward ? `Skip when the take profit is less than ${t.minReward} points from the close.` : "Off (0). Set it in Rule settings to skip trades whose take profit is too close." },
  ]
  const ftZones: RuleDef[] = [
    { id: "R1", title: "Occurrence", added: ADDED_FT, version: "FT", toggle: { on: t.srZones, onChange: tr("srZones"), disabled: off },
      body: `A candle pushes up (high ≥ the previous high), its high goes 0–20 points past a level's +${band} line, and the next candle closes 5+ points below that high. Support is the mirror on the −${band} lines. The opening candles don't count.` },
    { id: "R2", title: "2nd occurrence: a zone", added: ADDED_FT, version: "FT",
      body: `Two occurrences on the same line, with price back below the line between them, make a zone from the line to the highest high. It's drawn as a dashed box.` },
    { id: "R3", title: "Wait for the 3rd", added: ADDED_FT, version: "FT", toggle: { on: t.srZones && t.srBlock, onChange: (v) => setToolbox("trade", v ? { srZones: true, srBlock: true } : { srBlock: false }), disabled: off },
      body: "While a zone has 2 occurrences, E1 entries whose path to the target crosses it are skipped." },
    { id: "R4", title: "3rd push: bet the other way", added: ADDED_FT, version: "FT", toggle: { on: t.srZones && t.srBet, onChange: (v) => setToolbox("trade", v ? { srZones: true, srBet: true } : { srBet: false }), disabled: off },
      body: `The 3rd push past the line is a sell at resistance (buy at support), target ${step} points from the entry, stop at the zone's extreme.` },
    { id: "R5", title: "Broken zone", added: ADDED_FT, version: "FT", body: "A close beyond the zone's extreme breaks it; counting starts over." },
  ]
  const ftOther: RuleDef[] = [
    { id: "SC", title: "Scalp: late opening-range breakout", added: ADDED_FT, version: "FT", toggle: { on: t.scalp, onChange: tr("scalp"), disabled: off },
      body: `The range is the high and low of the first ${t.scalpRange} minutes. From ${t.scalpStart} minutes after the open, the first 1-minute close above the range is a buy, below it a sell; each side once a day. Target ${t.scalpTp} and stop ${t.scalpSl} points from the fill. ${t.scalpGuard === "flat" ? "No scalp while another trade is open." : t.scalpGuard === "same" ? "Only the open trade's way." : "Ignores other trades."}` },
    { id: "LB", title: "Level break", added: ADDED_FT, version: "FT", toggle: { on: t.lb, onChange: tr("lb"), disabled: off },
      body: `A candle touches a level (B1). The first later close past its ±${band} band is the break${t.lbBodyCross ? ", with its body crossing the band line" : ""} (B2). The next candle must open and close inside the corridor to the next level's band (B3); ${t.lbDirection === "color" ? "its colour picks the side" : t.lbDirection === "fade" ? "we bet back to the level" : "we go the break's way"} (B4). Target ${t.lbTarget === "points" ? `${t.lbTargetPts} points` : t.lbTarget === "edge" ? "the next level's band edge" : "the next level"}${t.lbStop ? `, stop ${t.lbStop} points` : ", no stop"}${t.lbAfter ? `, out if still behind the entry after ${t.lbAfter} candles` : ""}${t.lbRangeStop ? ", out on a close back inside the broken band" : ""}.` },
    { id: "XL", title: "Stop at the crossed level", added: ADDED_FT, version: "FT",
      toggle: { on: t.stop === "level", onChange: (v) => setToolbox("trade", { stop: v ? "level" : "signal_candle" }), disabled: off },
      body: "Their X2: wrong when price comes back across the broken level. With “Stop counts when: a candle closes past it” it's exactly their rule; on a touch it's their X11 wick stop." },
    { id: "XB", title: "Target: a close inside its band", added: ADDED_FT, version: "FT",
      toggle: { on: t.targetFill === "band", onChange: (v) => setToolbox("trade", { targetFill: v ? "band" : "touch" }), disabled: off },
      body: `Their X10: the win needs a candle to close within ${band} points of the target level (or past it); then we exit at the next open.` },
    { id: "XM", title: "Max loss", added: ADDED_FT, version: "FT",
      body: t.stopMax ? `No stop is ever more than ${t.stopMax} points from the fill (their X12).` : "Off (0). Set it in Rule settings to cap every stop at that many points from the fill (their X12)." },
  ]

  const ADDED_BK = "7 Dec 2026"
  const breakout: RuleDef[] = [
    { id: "BK1", title: "Strong body", added: ADDED_BK, version: "v1",
      toggle: { on: t.bodyMin > 0, onChange: (v) => setToolbox("trade", { bodyMin: v ? 0.55 : 0 }), disabled: off },
      body: t.bodyMin ? `E1's signal candle needs a body at least ${Math.round(t.bodyMin * 100)}% of its high–low range: green to buy, red to sell.` : "Off. On: E1's signal candle needs a body of at least 55% of its range." },
    { id: "BK2", title: "The swing crossed the level", added: ADDED_BK, version: "v1",
      toggle: { on: t.swingCross > 0, onChange: (v) => setToolbox("trade", { swingCross: v ? 30 : 0 }), disabled: off },
      body: `In the ${t.swingCross || 30} minutes before the signal candle (and during it) price was on the other side of the level: below it for a buy, above it for a sell. With “Previous close before the ±${band} line” this is your escape of the band.` },
    { id: "BK3", title: "Fair value gap and order block", added: ADDED_BK, version: "v1",
      toggle: { on: t.obFilter, onChange: tr("obFilter"), disabled: off },
      body: `A live order block the trade's way (5-minute blocks, as the chart draws them) that price reached in the 15 minutes before the signal. With E5 on too, ${t.confluence === "any" ? "either one is enough" : "both are needed"}.` },
    { id: "BK6", title: "Break of structure first", added: ADDED_BK, version: "v1",
      toggle: { on: t.bosFilter, onChange: tr("bosFilter"), disabled: off },
      body: `From your 2 Dec trades: a ${t.bosKind === "bos" ? "BOS with the trend" : "BOS or CHoCH"} the trade's way (a close below the last swing low for a sell) on ${t.bosTimeframe}-minute candles, in the ${t.bosWindow} minutes before the signal candle closes.` },
    { id: "BK4", title: "Entry windows", added: ADDED_BK, version: "v1",
      toggle: { on: !!t.windows, onChange: (v) => setToolbox("trade", { windows: v ? "13:00-15:00" : "" }), disabled: off },
      body: t.windows ? `Entries only when the signal candle closes in ${t.windows.replaceAll(",", " or ")}. Open trades run on to their exit or 15:20.` : "Off: entries any time in entry hours. The study found 13:00–15:00 steadiest and 9:30–10:30 the worst." },
    { id: "BK5", title: "Ladder exit", added: ADDED_BK, version: "v1",
      toggle: { on: t.trail === "ladder", onChange: (v) => setToolbox("trade", { trail: v ? "ladder" : "off" }), disabled: off },
      body: `No take-profit order rests. When price reaches the take profit (${t.targetGap} pts before the next level), the stop moves up to it and the next level becomes the aim, again and again. Out on the stop or at 15:20. The chart marks each step “SL → price”.` },
  ]

  const tabs = [
    { id: "setup", label: "Setup & entry" },
    { id: "breakout", label: "50/15 breakout" },
    { id: "ft", label: "Finance Trends rules" },
    { id: "value", label: "Value area" },
    { id: "exit", label: "Exit" },
    { id: "order", label: "Rule order & execution" },
  ]

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">Opening lines</h1>
          <p className="text-muted-foreground text-xs">Our own NIFTY strategy, rule by rule. These switches and the chart toolbar&apos;s are the same.</p>
        </div>
        <TabsList>
          {tabs.map((x) => (
            <TabsTrigger key={x.id} value={x.id}>{x.label}</TabsTrigger>
          ))}
        </TabsList>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-sm">On the chart</span>
          <Switch checked={o.enabled} onCheckedChange={op("enabled")} aria-label="Opening lines on the chart" />
        </div>
      </div>
      {/* each tab fits one laptop screen; smaller screens scroll this area only */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <TabsContent value="setup" className="grid items-start gap-3 lg:grid-cols-3">
          <Section title="Setup" description="How each day's starting line is found." rules={setup} />
          <Section title="Level and range" description="The grid every later rule is measured from." rules={levels} />
          <Section title="Entry" description="When a candle close becomes a trade." rules={entry} />
        </TabsContent>
        <TabsContent value="breakout">
          <Section title="50/15 breakout" description="Your 7 Dec 2026 rules on top of E1. Turn them all on at once with a “50/15 breakout” preset in the chart toolbar." rules={breakout} cols={2} />
        </TabsContent>
        <TabsContent value="ft" className="grid items-start gap-3 lg:grid-cols-3">
          <Section title="Entry filters" description="From the Finance Trends rule book, on top of E1. All off by default." rules={ftFilters} />
          <Section title="Resistance & support" description="Their v3: zones where price was pushed back twice past the same band line." rules={ftZones} />
          <Section title="More entries and exits" description="Their scalp and level-break strategies, and their exit variants, on our levels and Kite fills." rules={ftOther} />
        </TabsContent>
        <TabsContent value="value">
          <Section title="Value area" description="An independent entry rule set, on the same levels: trade rejection and acceptance at the edges of value." rules={value} cols={2} />
        </TabsContent>
        <TabsContent value="exit">
          <Section title="Exit" description="How an E1 trade ends. Value-area trades use their own wick stop and target (Value area tab), with the same order handling (X3–X5)." rules={exit} cols={3} />
        </TabsContent>
        <TabsContent value="order" className="grid items-start gap-3 lg:grid-cols-2">
          <Section title="Rule order" description="Checked in this order on every candle close, so one rule never quietly overrides another." rules={gates} />
          <Section title="Execution, as on Kite" description="How entries and exits fill, and how points and ₹ are counted. The chart preview, replay auto-trading and Lab backtests all use this." rules={execution}
            footer={<>
              <span className="text-muted-foreground text-sm">Run it over all of 2026 with the same rules.</span>
              <Button asChild size="sm" className="ml-auto">
                <Link href="/lab?strategy=opening_lines"><FlaskConical /> Backtest in Lab <ArrowRight /></Link>
              </Button>
            </>} />
        </TabsContent>
      </div>
    </Tabs>
  )
}
