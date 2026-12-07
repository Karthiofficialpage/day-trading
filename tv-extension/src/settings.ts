/** What the popup switches on and off; shared by the popup and the overlay. */
export type Settings = {
  on: boolean
  structure: boolean; bos: boolean; choch: boolean; swings: boolean
  orderBlocks: boolean; obHideBroken: boolean
  fvg: boolean; fvgHideFilled: boolean
  tpo: boolean
  va: boolean; vaMode: "prev_day" | "developing"; vaLines: boolean; vaBars: boolean; vaBucket: number; vaPct: number
  opening: boolean; step: number; bandPts: number; band: boolean; moves: boolean; levelLabels: boolean
}

export const DEFAULTS: Settings = {
  on: true,
  structure: true, bos: true, choch: true, swings: false,
  orderBlocks: true, obHideBroken: true,
  fvg: false, fvgHideFilled: true,
  tpo: false,
  va: true, vaMode: "prev_day", vaLines: true, vaBars: true, vaBucket: 5, vaPct: 70,
  opening: true, step: 50, bandPts: 15, band: true, moves: true, levelLabels: true,
}

export const STORAGE_KEY = "nselab"
