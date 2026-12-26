/** 1234567 -> 1.23M */
export const fmtVol = (v: number) => {
  const a = Math.abs(v), sign = v < 0 ? "−" : ""
  const cut = (x: number, u: string) => sign + (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + u
  return a >= 1e6 ? cut(a / 1e6, "M") : a >= 1e3 ? cut(a / 1e3, "K") : sign + String(+a.toFixed(2))
}
