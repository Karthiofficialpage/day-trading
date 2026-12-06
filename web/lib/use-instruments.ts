"use client"
import * as React from "react"
import { api, type Instrument } from "./api"
import { useReplay } from "./replay-store"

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
  // during a replay, the contract the session trades (futures lots or small units) wins
  const contract = useReplay()?.contract
  const bySymbol = React.useMemo(
    () => Object.fromEntries(list.map((i) => [i.symbol, contract?.[i.symbol] ? { ...i, ...contract[i.symbol] } : i])) as Record<string, Instrument>,
    [list, contract],
  )
  return { list, bySymbol }
}

export function refreshInstruments() {
  cache = null
  inflight = null
}
