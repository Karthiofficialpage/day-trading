export const DEFAULT_SESSIONS = "09:15-11:15,12:15-14:15"

export function parseSessions(spec: string) {
  if (!spec || spec === "all") return [{ name: "Full day", start: 555, end: 930, label: "09:15-15:30" }]
  return spec.split(",").map((p, i) => {
    const [a, b] = p.split("-").map((x) => {
      const [h, m] = x.trim().split(":").map(Number)
      return h * 60 + m
    })
    return { name: `S${i + 1}`, start: a, end: b, label: p.trim() }
  })
}

/** "Session 1" / "Session 2" / "Between sessions" / "Pre-open" / "Closed" for a minute of day */
export function sessionStatus(minute: number, spec = DEFAULT_SESSIONS) {
  if (minute < 555) return { label: "Pre-open", active: false }
  if (minute >= 930) return { label: "Closed", active: false }
  const s = parseSessions(spec)
  const i = s.findIndex((x) => minute >= x.start && minute < x.end)
  if (i >= 0) return { label: `Session ${i + 1} · ${s[i].label}`, active: true }
  return { label: "Between sessions", active: false }
}
