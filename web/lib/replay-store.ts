"use client"
// Live replay state shared by every page (top-bar tickers, terminal, order window).
import { useSyncExternalStore } from "react"
import { ENGINE_WS, type Bar, type Tick } from "./api"

type BarListener = (sym: string, bar: Bar) => void
type EventListener = (e: Tick["events"][number]) => void

let state: Tick | null = null
let connected = false
let ws: WebSocket | null = null
let retry: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()
const barListeners = new Set<BarListener>()
const eventListeners = new Set<EventListener>()

function emit() {
  listeners.forEach((l) => l())
}

export function applyTick(t: Tick) {
  state = t
  for (const [sym, bar] of Object.entries(t.bars || {})) barListeners.forEach((l) => l(sym, bar))
  for (const e of t.events || []) eventListeners.forEach((l) => l(e))
  emit()
}

function connect() {
  if (typeof window === "undefined" || ws) return
  ws = new WebSocket(`${ENGINE_WS}/replay/ws`)
  ws.onopen = () => {
    connected = true
    emit()
  }
  ws.onmessage = (m) => {
    try {
      const t = JSON.parse(m.data)
      if (t.type === "tick") applyTick(t)
      else if (t.type === "idle") {   // the replay was closed (a discarded practice day)
        state = null
        emit()
      }
    } catch {}
  }
  ws.onclose = () => {
    connected = false
    ws = null
    emit()
    retry = setTimeout(connect, 2000)
  }
}

export function send(cmd: Record<string, unknown>) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(cmd))
}

function subscribe(l: () => void) {
  listeners.add(l)
  connect()
  return () => {
    listeners.delete(l)
  }
}

export function useReplay() {
  return useSyncExternalStore(subscribe, () => state, () => null)
}

export function useReplayConnected() {
  return useSyncExternalStore(subscribe, () => connected, () => false)
}

export function onBar(l: BarListener) {
  barListeners.add(l)
  connect()
  return () => {
    barListeners.delete(l)
  }
}

export function onEvent(l: EventListener) {
  eventListeners.add(l)
  return () => {
    eventListeners.delete(l)
  }
}

export function stopRetry() {
  if (retry) clearTimeout(retry)
}
