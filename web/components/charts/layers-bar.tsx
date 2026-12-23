"use client"

import * as React from "react"
import Link from "next/link"
import {
  Activity, AlignHorizontalJustifyStart, BookA, CheckCheck, Route, ArrowLeftRight, Ban, Baseline, BookOpen, Bot, CandlestickChart, ChartColumn,
  ChevronsUpDown, CircleDot, Columns3, DoorOpen, Grid3x3, History, LogIn, MoveVertical, PanelTop, RectangleHorizontal,
  Settings2, Shield, SplitSquareVertical, Waypoints, Boxes, Sunrise, Tags, TrendingUp, ChartBarBig, Crosshair, Zap, type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Tip } from "@/components/charts/chart-toolbar"
import { Rail, RailWide } from "@/components/charts/rail"
import { PresetsButton } from "@/components/terminal/presets"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Toggle } from "@/components/ui/toggle"
import { api } from "@/lib/api"
import { price } from "@/lib/format"
import { useReplay } from "@/lib/replay-store"
import { engineRules, setToolbox, useOpeningDay, useToolbox, type ToolboxSettings } from "@/lib/toolbox"
import { cn } from "@/lib/utils"

type Opt = { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }

/** One layer: an icon toggle. Its tooltip says what it shows; a corner arrow opens its nested options. */
function Layer({ icon: Icon, label, hint, on, onChange, disabled, options, tone }: {
  icon: LucideIcon; label: string; hint: React.ReactNode; on: boolean; onChange: (v: boolean) => void
  disabled?: boolean; options?: Opt[]; tone?: "live"
}) {
  return (
    <div className="relative">
      <Tip side="left" label={`${label} · ${on ? "on" : "off"}`} hint={hint}>
        <Toggle size="lg" className={cn("px-0", tone === "live" && on && "bg-profit/15 text-profit data-[state=on]:bg-profit/15 data-[state=on]:text-profit")}
          pressed={on} onPressedChange={onChange} disabled={disabled} aria-label={label}>
          <Icon />
        </Toggle>
      </Tip>
      {options && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <button aria-label={`${label} options`}
              className="text-muted-foreground hover:text-foreground absolute right-0 bottom-0 size-2.5 disabled:opacity-40"
              style={{ clipPath: "polygon(100% 0, 100% 100%, 0 100%)", background: "currentColor" }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="left" align="start" className="w-60">
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {options.map((o) => (
              <DropdownMenuCheckboxItem key={o.label} checked={o.on} disabled={o.disabled} onSelect={(e) => e.preventDefault()} onCheckedChange={(v) => o.onChange(!!v)}>
                {o.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

function Group({ title }: { title: string }) {
  const wide = React.useContext(RailWide)
  return <div className={cn("text-muted-foreground pt-1 leading-tight font-medium tracking-wider uppercase", wide ? "px-2 text-[0.65rem]" : "text-center text-[0.55rem]")}>{title}</div>
}

function Choice<T extends string>({ id, label, value, onChange, items, help }: {
  id: string; label: string; value: T; onChange: (v: T) => void; items: [T, string][]; help?: string
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
        </SelectContent>
      </Select>
      {help && <FieldDescription>{help}</FieldDescription>}
    </Field>
  )
}

function Num({ id, label, value, min, max, onChange, help }: { id: string; label: string; value: number; min: number; max: number; onChange: (v: number) => void; help?: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} type="number" className="num" value={value} min={min} max={max}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) onChange(v) }} />
      {help && <FieldDescription>{help}</FieldDescription>}
    </Field>
  )
}

/** Levels, entry, exit and execution settings in one panel. */
function RuleSettings({ disabled }: { disabled: boolean }) {
  const box = useToolbox()
  const o = box.opening, t = box.trade
  const op = (k: keyof ToolboxSettings["opening"]) => (v: number | boolean) => setToolbox("opening", { [k]: v })
  const tr = <K extends keyof ToolboxSettings["trade"]>(k: K) => (v: ToolboxSettings["trade"][K]) => setToolbox("trade", { [k]: v } as Partial<ToolboxSettings["trade"]>)
  return (
    <Popover>
      <Tip side="left" label="Rule settings" hint="Levels, entry, exit and how orders are filled.">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-lg" aria-label="Rule settings" disabled={disabled}><Settings2 /></Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="left" align="end" className="w-80 p-0">
        <ScrollArea className="h-[min(70vh,640px)]">
          <div className="p-4">
            <FieldGroup>
              <FieldSet>
                <FieldLegend>Levels</FieldLegend>
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-step" label="Points apart" value={o.step} min={5} max={500} onChange={op("step")} />
                  <Num id="rs-band" label="Noise band ±" value={o.bandPts} min={0} max={200} onChange={op("bandPts")} />
                </div>
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Entry · E1</FieldLegend>
                <Choice id="rs-cross" label="The candle must cross the level" value={t.cross} onChange={tr("cross")}
                  help={t.cross === "open_or_move" || t.cross === "move" ? `A real move: the close leaves a level's ±${o.bandPts} band on the far side from the last real close, even if an earlier candle did the crossing (the ▲/▼ marks).` : undefined}
                  items={[
                  ["open_or_move", "Body crosses, or a real move"], ["move", "A real move (▲/▼) only"], ["open", "Open on the other side (body crosses)"], ["prev_close", "Previous close on the other side"], ["line", `Previous close before the ±${o.bandPts} line (Finance Trends)`], ["wick", "Wick on the other side"]]} />
                <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-tf" label="Candle" value={String(t.timeframe)} onChange={(v) => tr("timeframe")(Number(v))} items={[["1", "1 min"], ["3", "3 min"], ["5", "5 min"], ["10", "10 min"], ["15", "15 min"]]} />
                  <Choice id="rs-dir" label="Direction" value={t.direction} onChange={tr("direction")} items={[["both", "Up and down"], ["long", "Up only"], ["short", "Down only"]]} />
                </div>
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Entry filters · E1</FieldLegend>
                <FieldDescription>From the Finance Trends rule book. All off by default.</FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-emin" label="Close at least (pts, E8)" value={t.entryMin} min={0} max={100} onChange={tr("entryMin")} help="0 = just the band" />
                  <Num id="rs-emax" label="Close at most (pts, E2)" value={t.entryMax} min={0} max={100} onChange={tr("entryMax")} help="0 = no cap · v2 used 20" />
                </div>
                <Choice id="rs-from" label="Opening watch: first entry from (E4)" value={t.entryFrom} onChange={tr("entryFrom")}
                  items={[["09:17", "09:17 · no watch"], ["09:30", "09:30"], ["09:45", "09:45 · 30 min"], ["10:15", "10:15 · 1 hour"]]} />
                <Choice id="rs-confirm" label="Next candle decides (E10)" value={t.confirm} onChange={tr("confirm")}
                  help={t.confirm === "follow" ? "Against the signal, it's a bet back to the broken level, stopped at the next level the other way." : undefined}
                  items={[["off", "Off: enter on the signal"], ["same", "Enter only if it agrees"], ["follow", "Go the way it closes"]]} />
                <Num id="rs-minrw" label="Min reward to the take profit (pts)" value={t.minReward} min={0} max={50} onChange={tr("minReward")} />
                {([["trend", "With the day: buys above the 09:15 open, sells below (E7)"], ["fvg", "Needs a fair value gap the trade's way (E5)"],
                  ["rearm", "A level that paid waits for a retest (E11)"], ["failWait", "After a stop, wait for a touch one level away (E6)"],
                  ["exitWait", "No entry on the candle that closed a trade"]] as const).map(([k, l]) => (
                  <Field key={k} orientation="horizontal">
                    <FieldLabel htmlFor={`rs-${k}`} className="font-normal">{l}</FieldLabel>
                    <Switch id={`rs-${k}`} checked={t[k]} onCheckedChange={tr(k)} />
                  </Field>
                ))}
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Entry · Scalp (SC1–SC5)</FieldLegend>
                <FieldDescription>Late opening-range breakout on 1-minute candles, with its own target and stop from the fill.</FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-scr" label="Range (min)" value={t.scalpRange} min={5} max={60} onChange={tr("scalpRange")} />
                  <Num id="rs-scs" label="Trade after (min)" value={t.scalpStart} min={0} max={240} onChange={tr("scalpStart")} />
                  <Num id="rs-sct" label="Target (pts)" value={t.scalpTp} min={1} max={100} onChange={tr("scalpTp")} />
                  <Num id="rs-scl" label="Stop (pts)" value={t.scalpSl} min={1} max={100} onChange={tr("scalpSl")} />
                </div>
                <Choice id="rs-scg" label="While another trade is open" value={t.scalpGuard} onChange={tr("scalpGuard")}
                  items={[["flat", "No scalp"], ["same", "Only the same way"], ["none", "Scalp anyway"]]} />
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Entry · Level break (B1–B5)</FieldLegend>
                <FieldDescription>Touch a level, break its band, and the next candle holding the corridor decides.</FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-lbd" label="Side" value={t.lbDirection} onChange={tr("lbDirection")} items={[["color", "Corridor candle's colour"], ["fade", "Back to the level"], ["break", "The break's way"]]} />
                  <Choice id="rs-lbt" label="Target" value={t.lbTarget} onChange={tr("lbTarget")} items={[["level", "Next level"], ["edge", "Its band edge"], ["points", "Points"]]} />
                  {t.lbTarget === "points" && <Num id="rs-lbp" label="Target (pts)" value={t.lbTargetPts} min={1} max={100} onChange={tr("lbTargetPts")} />}
                  <Num id="rs-lba" label="Time exit after (candles)" value={t.lbAfter} min={0} max={60} onChange={tr("lbAfter")} />
                  <Num id="rs-lbs" label="Stop (pts, 0 = none)" value={t.lbStop} min={0} max={100} onChange={tr("lbStop")} />
                </div>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-lbrs" className="font-normal">Out on a close back inside the broken band (T4)</FieldLabel>
                  <Switch id="rs-lbrs" checked={t.lbRangeStop} onCheckedChange={tr("lbRangeStop")} />
                </Field>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-lbbc" className="font-normal">The break candle&apos;s body must cross the band (B2)</FieldLabel>
                  <Switch id="rs-lbbc" checked={t.lbBodyCross} onCheckedChange={tr("lbBodyCross")} />
                </Field>
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Entry · Value area (V1–V4)</FieldLegend>
                <FieldDescription>Read on its own candle. Stops sit past the rejection wick; the E1 exit settings below don&apos;t apply.</FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-vamode" label="Profile" value={t.vaMode} onChange={tr("vaMode")} items={[["prev_day", "Yesterday's"], ["developing", "Today's, from 10:15"]]} />
                  <Choice id="rs-vatf" label="Candle" value={String(t.vaTimeframe)} onChange={(v) => tr("vaTimeframe")(Number(v))} items={[["1", "1 min"], ["3", "3 min"], ["5", "5 min"], ["15", "15 min"]]} />
                </div>
                <Choice id="rs-vatgt" label="Target" value={t.vaTarget} onChange={tr("vaTarget")}
                  help="Acceptance trades (V3) always target the next level; a failed breakout (V4) targets the other side of value."
                  items={[["poc", "Point of control"], ["level", `Next ${o.step}-point level`]]} />
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-vahold" label="Closes outside = accepted" value={t.vaHold} min={1} max={10} onChange={tr("vaHold")} />
                  <Num id="rs-vabuf" label="Stop past the wick" value={t.vaStopBuffer} min={0} max={50} onChange={tr("vaStopBuffer")} />
                  <Num id="rs-vapct" label="Value area %" value={t.vaPct} min={50} max={95} onChange={tr("vaPct")} />
                  <Num id="rs-vabkt" label="Row size (pts)" value={t.vaBucket} min={1} max={50} onChange={tr("vaBucket")} />
                </div>
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>50/15 breakout</FieldLegend>
                <FieldDescription>Your 7 Dec 2026 rules: a strong candle escapes a level&apos;s ±{o.bandPts} band after the swing crossed it, with an FVG and / or an order block. All off by default.</FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-body" label="Strong body" value={String(t.bodyMin)} onChange={(v) => tr("bodyMin")(Number(v))}
                    items={[["0", "Off"], ["0.5", "50% of range"], ["0.55", "55% of range"], ["0.6", "60% of range"], ["0.7", "70% of range"]]} />
                  <Choice id="rs-swing" label="Swing crossed the level" value={String(t.swingCross)} onChange={(v) => tr("swingCross")(Number(v))}
                    items={[["0", "Off"], ["15", "In the 15 min before"], ["30", "In the 30 min before"], ["60", "In the hour before"]]} />
                </div>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-ob" className="font-normal">Needs an order block the trade&apos;s way (5-min blocks, reached in the 15 min before)</FieldLabel>
                  <Switch id="rs-ob" checked={t.obFilter} onCheckedChange={tr("obFilter")} />
                </Field>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-bos" className="font-normal">Needs a break of structure the trade&apos;s way first (BOS ↓ for a sell)</FieldLabel>
                  <Switch id="rs-bos" checked={t.bosFilter} onCheckedChange={tr("bosFilter")} />
                </Field>
                {t.bosFilter && <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-bosk" label="Which breaks" value={t.bosKind} onChange={tr("bosKind")} items={[["bos", "BOS (with the trend)"], ["any", "BOS or CHoCH"]]} />
                  <Choice id="rs-bosw" label="Within" value={String(t.bosWindow)} onChange={(v) => tr("bosWindow")(Number(v))} items={[["5", "5 min"], ["10", "10 min"], ["15", "15 min"], ["20", "20 min"], ["30", "30 min"]]} />
                  <Choice id="rs-bost" label="Structure on" value={String(t.bosTimeframe)} onChange={(v) => tr("bosTimeframe")(Number(v))} items={[["1", "1-min candles"], ["5", "5-min candles"], ["15", "15-min candles"]]} />
                </div>}
                {t.fvg && t.obFilter && <Choice id="rs-conf" label="Fair value gap and order block" value={t.confluence} onChange={tr("confluence")}
                  items={[["all", "Both needed"], ["any", "Either one is enough"]]} />}
                <Choice id="rs-win" label="Entry windows" value={t.windows} onChange={tr("windows")}
                  help={t.windows ? "Signals whose candle closes outside these windows are skipped. Open trades still run to their exit." : undefined}
                  items={[["", "Any time (entry hours only)"], ["09:30-11:30,12:30-14:30", "09:30–11:30 + 12:30–14:30"], ["10:30-11:30,12:30-15:00", "10:30–11:30 + 12:30–15:00"], ["12:30-15:00", "12:30–15:00"], ["13:00-15:00", "13:00–15:00 (best in the study)"]]} />
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Exit</FieldLegend>
                <div className="grid grid-cols-2 gap-3">
                  <Choice id="rs-tgt" label="Target" value={t.target} onChange={tr("target")} items={[["next_level", "Next level"], ["none", "None"]]} />
                  <Choice id="rs-tfill" label="Target counts when" value={t.targetFill} onChange={tr("targetFill")} items={[["touch", "A wick touches it"], ["close", "A candle closes at it"], ["band", `A close inside its ±${o.bandPts}`]]} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-tgap" label="Take profit before target" value={t.targetGap} min={0} max={25} onChange={tr("targetGap")} />
                  {t.stop === "signal_close" && <Num id="rs-soff" label="Stop past the close (pts)" value={t.stopOffset} min={0} max={100} onChange={tr("stopOffset")} />}
                  {t.stop !== "points" && <Num id="rs-smax" label="Max loss (pts, 0 = no cap)" value={t.stopMax} min={0} max={200} onChange={tr("stopMax")} />}
                </div>
                <Choice id="rs-stop" label="Stop loss" value={t.stop} onChange={tr("stop")}
                  help={t.stop === "signal_close" ? `The stop is ${t.stopOffset} points past the signal candle's close: below it for a buy, above it for a sell.` : t.stop === "signal_candle" ? `SL-M at the low (buy) or high (sell) of the candle that decided the entry, placed with the entry${t.stopMax ? `; never further than ${t.stopMax} points from the fill` : ""}. Best of the stops in the 2026 backtest.` : undefined}
                  items={[
                  ["signal_candle", "Deciding candle's low / high"], ["signal_close", "Signal candle's close ± points"], ["level", "The crossed level (Finance Trends)"], ["opposite_level", "Opposite level (−1 level)"], ["level_band", "Crossed level's band"], ["points", "Points from entry, with a wait"]]} />
                {t.stop !== "points" && (
                  <Choice id="rs-stopon" label="Stop counts when" value={t.stopOn} onChange={tr("stopOn")}
                    help={t.stopOn === "touch" ? "An SL-M rests with the broker: out at the stop price as soon as price trades into it." : "Out at market after a candle closes past the stop. Signal results use that close."}
                    items={[["touch", "Price touches it (SL-M in the API)"], ["close", "A candle closes past it"]]} />
                )}
                {t.stop === "points" && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <Num id="rs-spts" label="Stop points" value={t.stopPts} min={1} max={200} onChange={tr("stopPts")} />
                      <Num id="rs-wait" label="Wait candles" value={t.waitCandles} min={0} max={30} onChange={tr("waitCandles")} />
                    </div>
                    <Choice id="rs-check" label={`At candle ${t.waitCandles}'s close, exit if it is`} value={t.check} onChange={tr("check")}
                      help={`During the wait the ${t.stopPts}-point stop is not used. After the check it rests as a stop order.`}
                      items={[["past_stop", `Past the ${t.stopPts}-point stop`], ["not_in_profit", "Not in profit"]]} />
                    <Choice id="rs-hard" label="Safety stop while waiting" value={t.hardStop} onChange={tr("hardStop")}
                      items={[["opposite_level", "Opposite level"], ["none", "None"]]} />
                  </>
                )}
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-near" className="font-normal">Skip if the close is already inside the target level&apos;s ±{o.bandPts} zone</FieldLabel>
                  <Switch id="rs-near" checked={t.nearTarget} onCheckedChange={tr("nearTarget")} />
                </Field>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-next" className="font-normal">Exit if the next candle closes against the signal close</FieldLabel>
                  <Switch id="rs-next" checked={t.nextClose} onCheckedChange={tr("nextClose")} />
                </Field>
                <Choice id="rs-trail" label="Move the stop" value={t.trail} onChange={tr("trail")}
                  help={t.trail === "ladder" ? "No take-profit order rests. When price reaches the take profit, the stop moves up to it and the next level becomes the aim, again and again. Out on the stop or at 15:20." : t.trail !== "off" ? "After each candle the stop follows the best price since the entry, never back." : undefined}
                  items={[["off", "Never (fixed stop)"], ["ladder", "Ladder: up to each level reached"], ["risk", "Trail by the starting risk"], ["points", "Trail by points"]]} />
                {t.trail === "points" && <Num id="rs-tpts" label="Trail distance (pts)" value={t.trailPts} min={1} max={200} onChange={tr("trailPts")} />}
                <Choice id="rs-so" label="Stop order" value={t.stopOrder} onChange={tr("stopOrder")} items={[["SL-M", "SL-M (market once triggered)"], ["SL", "SL (limit 5 pts past trigger)"]]} />
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend>Execution</FieldLegend>
                <Choice id="rs-fill" label="Entry fill" value={t.fill} onChange={tr("fill")}
                  help="Kite: the close is known only after the candle ends, so a market order fills at the next candle's open."
                  items={[["next_open", "Next candle's open (as on Kite)"], ["signal_close", "Signal candle's close (ideal)"]]} />
                <Choice id="rs-size" label="Size per trade" value={t.size} onChange={tr("size")}
                  help="Futures trade in lots of 65; small size trades single units. Set the contract and capital when you start a replay."
                  items={[["fixed", "Fixed lots / units"], ["max", "As many as the free margin allows"]]} />
                <div className="grid grid-cols-2 gap-3">
                  <Num id="rs-lots" label={t.size === "max" ? "Lots / units (unused)" : "Lots / units"} value={t.lots} min={1} max={10000} onChange={tr("lots")} />
                  {t.dayLimit && <Num id="rs-max" label="Max trades / day" value={t.maxTrades} min={1} max={50} onChange={tr("maxTrades")} />}
                </div>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-daylimit" className="font-normal">Day limit (G4): cap trades per day</FieldLabel>
                  <Switch id="rs-daylimit" checked={t.dayLimit} onCheckedChange={tr("dayLimit")} />
                </Field>
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-par" className="font-normal">Parallel trades: a new signal opens another trade while one runs</FieldLabel>
                  <Switch id="rs-par" checked={t.parallel} onCheckedChange={tr("parallel")} />
                </Field>
                {t.parallel && <Num id="rs-maxopen" label="Open at once (0 = no limit)" value={t.maxOpen} min={0} max={10} onChange={tr("maxOpen")} />}
                {!t.parallel && <Choice id="rs-opp" label="Opposite signal while in a trade" value={t.onOpposite} onChange={tr("onOpposite")}
                  items={[["ignore", "Ignore it"], ["exit", "Exit the trade"], ["reverse", "Exit and reverse"]]} />}
                <Choice id="rs-until" label="No new entries after" value={t.entryUntil} onChange={tr("entryUntil")}
                  items={[["12:00", "12:00"], ["14:00", "14:00"], ["14:30", "14:30"], ["15:00", "15:00"], ["15:15", "15:15"]]} />
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="rs-room" className="font-normal">Skip when the close is already past the target</FieldLabel>
                  <Switch id="rs-room" checked={t.noRoom} onCheckedChange={tr("noRoom")} />
                </Field>
              </FieldSet>
            </FieldGroup>
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  )
}

/** Right-hand strip: every layer the chart can draw and every rule of our strategy, one toggle each. */
export function LayersBar() {
  const box = useToolbox()
  const c = box.chart, o = box.opening, t = box.trade
  const replay = useReplay()
  const { setups } = useOpeningDay()
  const today = setups.at(-1)
  const chart = (k: keyof ToolboxSettings["chart"]) => (v: boolean) => setToolbox("chart", { [k]: v })
  const rule = (k: keyof ToolboxSettings["opening"]) => (v: boolean) => setToolbox("opening", { [k]: v })
  const trade = (k: keyof ToolboxSettings["trade"]) => (v: boolean) => setToolbox("trade", { [k]: v })
  const off = !o.enabled
  const auto = !!replay?.auto
  const rulesJson = JSON.stringify(engineRules(box))

  const setAuto = React.useCallback(async (on: boolean) => {
    try {
      await api("/replay/auto", { method: "POST", json: { enabled: on, rules: JSON.parse(rulesJson) } })
      toast[on ? "success" : "info"](on ? "Auto-trading on: entries with target and stop orders" : "Auto-trading off. Open orders stay as they are.")
    } catch (e) {
      toast.error((e as Error).message)
    }
  }, [rulesJson])
  // keep the engine's rules in step with the settings while auto-trading is on
  const autoRef = React.useRef(auto)
  React.useEffect(() => {
    autoRef.current = auto
  }, [auto])
  React.useEffect(() => {
    if (autoRef.current) api("/replay/auto", { method: "POST", json: { enabled: true, rules: JSON.parse(rulesJson) } }).catch(() => {})
  }, [rulesJson])

  return (
    <Rail side="right" storageKey="layers">
      <Group title="Chart" />
      <Layer icon={Columns3} label="Session shading" hint="Shades the strategy session windows (09:15–11:15, 12:15–14:15)." on={c.sessions} onChange={chart("sessions")} />
      <Layer icon={ChevronsUpDown} label="Running day high / low" hint="Day H and Day L lines that follow the day's high and low." on={c.running} onChange={chart("running")} />
      <Layer icon={History} label="Previous day" hint="PDH, PDL and PDC: yesterday's high, low and close." on={c.prevDay} onChange={chart("prevDay")} />
      <Layer icon={DoorOpen} label="Today's open" hint="A dotted line at the day's opening price." on={c.open} onChange={chart("open")} />
      <Layer icon={ArrowLeftRight} label="Orders & positions" hint="Your fills, open position line and pending order lines (target, stop)." on={c.trades} onChange={chart("trades")} />
      <Layer icon={Tags} label="OHLC legend" hint="Open, high, low, close at the top left." on={c.legend} onChange={chart("legend")} />
      <Layer icon={PanelTop} label="Candle details card" hint="Full candle details when you hover a candle." on={c.candleCard} onChange={chart("candleCard")} />

      <Separator className="my-1 w-6" />
      <Group title="Study" />
      <Layer icon={ChartColumn} label="Volume" hint="Volume bars. Index data has no volume." on={c.volume} onChange={chart("volume")} />
      <Layer icon={Activity} label="Delta" hint="Each bar's delta and the day's running total (price change when there is no volume)." on={c.delta} onChange={chart("delta")} />
      <Layer icon={AlignHorizontalJustifyStart} label="TPO profile" hint="30-minute letters, POC, value area and initial balance." on={c.tpo} onChange={chart("tpo")} />
      <Layer icon={RectangleHorizontal} label="Fair value gaps" hint="Three-candle imbalances, shaded until filled. More in the corner arrow." on={c.fvg} onChange={chart("fvg")}
        options={[
          { label: "Hide filled gaps", on: c.fvgHideFilled, onChange: chart("fvgHideFilled"), disabled: !c.fvg },
          { label: "Across days (off: current day)", on: c.fvgAllDays, onChange: chart("fvgAllDays"), disabled: !c.fvg },
        ]} />
      <Layer icon={Waypoints} label="Structure · BOS / CHoCH" hint="A close beyond the last swing high / low. With the trend it's a BOS (break of structure, green/red); against it a CHoCH (change of character, orange dashed): the trend may be turning. Swings: highest/lowest of 2 candles each side. From Market Lab." on={c.structure} onChange={chart("structure")}
        options={[
          { label: "BOS: break of structure", on: c.bos, onChange: chart("bos"), disabled: !c.structure },
          { label: "CHoCH: change of character", on: c.choch, onChange: chart("choch"), disabled: !c.structure },
          { label: "Swing labels (HH, HL, LH, LL)", on: c.swingLabels, onChange: chart("swingLabels"), disabled: !c.structure },
          { label: "Across days (off: current day)", on: c.smcAllDays, onChange: chart("smcAllDays") },
        ]} />
      <Layer icon={Boxes} label="Order blocks" hint="For every BOS / CHoCH, the last opposite-colour candle before the move (the last red candle before an up break): where big orders went in. Drawn until a close goes through it; marked fresh or tested. From Market Lab." on={c.orderBlocks} onChange={chart("orderBlocks")}
        options={[
          { label: "Hide broken blocks", on: c.obHideBroken, onChange: chart("obHideBroken"), disabled: !c.orderBlocks },
          { label: "Across days (off: current day)", on: c.smcAllDays, onChange: chart("smcAllDays") },
        ]} />

      <Separator className="my-1 w-6" />
      <Group title="Setup" />
      <PresetsButton />
      <Layer icon={Sunrise} label="Opening lines" on={o.enabled} onChange={rule("enabled")}
        hint={<>Our strategy on the chart.{today && <span className="mt-1 block">{today.date}: {today.start != null ? `start ${price(today.start)} (1st candle ${today.source})` : "doji opening, no trades"}</span>}</>}
        options={[{ label: "Every loaded day (off: latest day)", on: o.allDays, onChange: rule("allDays"), disabled: off }]} />
      <Layer icon={CandlestickChart} label="Opening combo" hint="Labels the 09:15 and 09:16 candles 1 and 2." on={o.combo} onChange={rule("combo")} disabled={off} />
      <Layer icon={Baseline} label="Starting line" hint="1st candle's low if the 2nd is green, its high if the 2nd is red." on={o.startLine} onChange={rule("startLine")} disabled={off} />
      <Layer icon={Ban} label="Doji opening" hint="Marks doji-opening days: no line, no trades." on={o.doji} onChange={rule("doji")} disabled={off} />

      <Separator className="my-1 w-6" />
      <Group title="Levels" />
      <Layer icon={Grid3x3} label={`Level grid · ${o.step} pts`} hint="A level every step above and below the starting line. Labels in the corner arrow." on={o.levels} onChange={rule("levels")} disabled={off}
        options={[
          { label: "Level labels (+50, −100…)", on: o.labels, onChange: rule("labels"), disabled: off },
          { label: `Band labels (±${o.bandPts})`, on: o.bandLabels, onChange: rule("bandLabels"), disabled: off || !o.band },
        ]} />
      <Layer icon={MoveVertical} label={`Noise band · ±${o.bandPts}`} hint="Closes inside the band are noise." on={o.band} onChange={rule("band")} disabled={off} />
      <Layer icon={TrendingUp} label="Real moves" hint="▲/▼ on each close that ends beyond a band." on={o.moves} onChange={rule("moves")} disabled={off} />

      <Separator className="my-1 w-6" />
      <Group title="Trade" />
      <Layer icon={LogIn} label="E1 entries" hint="15-point close past a level: green closes 15+ above a crossed level (up), red 15+ below (down)." on={t.e1} onChange={trade("e1")} disabled={off}
        options={[
          { label: "Why each entry was taken", on: t.reasons, onChange: trade("reasons"), disabled: off },
          { label: "Show skipped signals and why", on: t.skipped, onChange: trade("skipped"), disabled: off },
        ]} />
      <Layer icon={CheckCheck} label="Prediction results" hint="✓ target reached first, ✗ stop first, ○ neither by 15:20, … still running. A dotted line joins each signal to where it was settled. Full list in the Signals tab." on={t.outcomes} onChange={trade("outcomes")} disabled={off} />
      <Layer icon={Route} label="Trade path" hint="Each trade numbered (#1, #2 … per day): the dashed line is the plan (entry to target), the solid line is what the market actually did until the exit, green or red by result." on={t.paths} onChange={trade("paths")} disabled={off} />
      <Layer icon={CircleDot} label="Target & stop zones" hint="Green to the target (next level, with the take-profit line just before it), red to the stop (the trigger candle's low / high by default), with points per trade." on={t.zones} onChange={trade("zones")} disabled={off} />

      <Layer icon={Shield} label="Resistance & support (R1–R5)" hint="Zones where price was pushed back twice past the same band line. E1 waits while one is in the way (R3); the 3rd push is a bet the other way (R4)." on={t.srZones} onChange={trade("srZones")} disabled={off}
        options={[
          { label: "R3: skip E1 through a 2-touch zone", on: t.srBlock, onChange: trade("srBlock"), disabled: off || !t.srZones },
          { label: "R4: bet the 3rd push", on: t.srBet, onChange: trade("srBet"), disabled: off || !t.srZones },
        ]} />
      <Layer icon={Zap} label="Scalp (SC1–SC5)" hint={`First close outside the 09:15 ${t.scalpRange}-minute range after ${t.scalpStart} min: ${t.scalpTp}-pt target, ${t.scalpSl}-pt stop. Settings in the gear.`} on={t.scalp} onChange={trade("scalp")} disabled={off} />
      <Layer icon={SplitSquareVertical} label="Level break (B1–B5)" hint="Touch a level, break its band, then the next candle inside the corridor picks the side. Settings in the gear." on={t.lb} onChange={trade("lb")} disabled={off} />

      <Separator className="my-1 w-6" />
      <Group title="Value" />
      <Layer icon={ChartBarBig} label="Value area" hint="Time-at-price profile (index data has no volume): POC is the longest row, VAH/VAL bound 70% of it. Yesterday's profile is drawn over today. Profile rows in the corner arrow." on={t.vaLines} onChange={trade("vaLines")} disabled={off}
        options={[{ label: "Profile rows, sideways", on: t.vaBars, onChange: trade("vaBars"), disabled: off }]} />
      <Layer icon={Crosshair} label="Value-area entries" hint="V1/V2 rejection wick back inside value, V3 acceptance (two closes outside, the edge flips), V4 failed breakout. Stop past the wick. Pick rules in the corner arrow." on={t.va} onChange={trade("va")} disabled={off}
        options={[
          { label: "V1/V2 rejection at VAL/VAH", on: t.vaReject, onChange: trade("vaReject"), disabled: off || !t.va },
          { label: "V3 acceptance, flipped edge", on: t.vaAccept, onChange: trade("vaAccept"), disabled: off || !t.va },
          { label: "V4 failed breakout", on: t.vaFailed, onChange: trade("vaFailed"), disabled: off || !t.va },
        ]} />
      <RuleSettings disabled={off} />
      <Layer icon={Bot} tone="live" label="Auto-trade" disabled={!replay || off || !!replay.practice || !(t.e1 || t.va || t.scalp || t.lb)}
        hint={replay?.practice ? "Practice days are traded by hand. The signals still show on the chart." : replay ? "Places E1 and value-area entries as market orders, then a LIMIT target and an SL-M stop (one cancels the other), like a Kite Connect algo." : "Start a replay to auto-trade."}
        on={auto} onChange={setAuto} />
      <Tip side="left" label="Glossary" hint="What every short form means: Day L, PDH, POC, VAH, SL-M, OCO…">
        <Button variant="ghost" size="icon-lg" asChild aria-label="Glossary">
          <Link href="/glossary"><BookA /></Link>
        </Button>
      </Tip>
      <Tip side="left" label="Strategy guide" hint="Every rule, the order they apply in, and how fills are calculated.">
        <Button variant="ghost" size="icon-lg" asChild aria-label="Strategy guide">
          <Link href="/strategy"><BookOpen /></Link>
        </Button>
      </Tip>
    </Rail>
  )
}
