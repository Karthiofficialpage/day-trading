/** What the popup switches on and off; shared by the popup and the overlay. */
export type Settings = {
  on: boolean
  paper: boolean   // the paper trading panel (src/paper.ts)
  day: boolean     // the Day results panel: a whole day of auto trades, apart from paper trading (src/day.ts)
  structure: boolean; bos: boolean; choch: boolean; swings: boolean
  orderBlocks: boolean; obHideBroken: boolean
  fvg: boolean; fvgHideFilled: boolean
  tpo: boolean
  footprint: boolean; fpZones: boolean; fpHideBroken: boolean; fpRows: boolean; fpDelta: boolean; fpPanel: boolean   // src/footprint/
  absorption: boolean; abPct: number; abVolume: number   // src/footprint/absorption.ts
  bubbles: boolean; buMeasure: "either" | "volume" | "delta"; buLabel: "volume" | "delta" | "both" | "none"; buNear: boolean; buPlace: "strong" | "edge" | "poc"; buArrows: "big" | "all" | "off"; buThree: boolean; buWait: number   // src/footprint/bubbles.ts
  buLook: number; buSmall: number; buMedium: number; buLarge: number; buBalanced: number; buSize: number
  va: boolean; vaMode: "prev_day" | "developing"; vaLines: boolean; vaBars: boolean; vaBucket: number; vaPct: number
  opening: boolean; levelFrom: "candles" | "open"; step: number; bandPts: number; band: boolean; moves: boolean; levelLabels: boolean
}

export const DEFAULTS: Settings = {
  on: true,
  paper: true,
  day: true,
  structure: true, bos: true, choch: true, swings: false,
  orderBlocks: true, obHideBroken: true,
  fvg: false, fvgHideFilled: true,
  tpo: false,
  footprint: true, fpZones: true, fpHideBroken: true, fpRows: false, fpDelta: true, fpPanel: true,
  absorption: true, abPct: 20, abVolume: 1,
  bubbles: true, buMeasure: "either", buLabel: "volume", buNear: false, buPlace: "strong", buArrows: "big", buThree: true, buWait: 12,
  buLook: 100, buSmall: 75, buMedium: 90, buLarge: 97, buBalanced: 5, buSize: 100,
  va: true, vaMode: "prev_day", vaLines: true, vaBars: true, vaBucket: 5, vaPct: 70,
  opening: true, levelFrom: "candles", step: 50, bandPts: 15, band: true, moves: true, levelLabels: true,
}

export const STORAGE_KEY = "nselab"
