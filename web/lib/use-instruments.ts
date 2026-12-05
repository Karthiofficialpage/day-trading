"use client"
import * as React from "react"
import { api, type Instrument } from "./api"

let cache: Instrument[] | null = null
let inflight: Promise<Instrument[]> | null = null

export function useInstruments() {
  const [list, setList] = React.useState<Instrument[]>(cache ?? [])
  React.useEffect(() => {
    if (cache) return
    inflight ??= api<Instrument[]>("/instruments")
    inflight.then((l) => {
      cache = l
      setList(l)
    }).catch(() => { inflight = null })
  }, [])
  const bySymbol = React.useMemo(() => Object.fromEntries(list.map((i) => [i.symbol, i])), [list])
  return { list, bySymbol }
}

export function refreshInstruments() {
  cache = null
  inflight = null
}
