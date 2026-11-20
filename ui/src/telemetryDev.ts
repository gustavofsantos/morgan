// Forwards UI events to the Rust sink through the `telemetry_log` command. Dev only: see telemetry.ts.
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { TelemetryFields } from './telemetry'

const FLUSH_INTERVAL_MS = 1000
const FRAME_WINDOW_MS = 5000
const FRAME_BUDGET_MS = 1000 / 60
/** A gap this long is a hidden tab or a pause, not a slow frame. */
const MAX_FRAME_MS = 1000

type Event = { name: string; fields: TelemetryFields }

let pending: Event[] = []
let timer: number | undefined

export function send(name: string, fields: TelemetryFields): void {
  if (!isTauri()) return
  pending.push({ name, fields })
  timer ??= window.setTimeout(flush, FLUSH_INTERVAL_MS)
}

function flush(): void {
  timer = undefined
  const events = pending
  pending = []
  if (events.length > 0) invoke('telemetry_log', { events }).catch(() => {})
}

export type FrameSummary = { frames: number; median_ms: number; p95_ms: number; over_budget_pct: number }

const round = (value: number) => Math.round(value * 100) / 100

export function summarizeFrames(deltas: number[]): FrameSummary | null {
  if (deltas.length === 0) return null
  const sorted = [...deltas].sort((a, b) => a - b)
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]
  const over = deltas.filter((delta) => delta > FRAME_BUDGET_MS).length
  return {
    frames: deltas.length,
    median_ms: round(at(0.5)),
    p95_ms: round(at(0.95)),
    over_budget_pct: round((over / deltas.length) * 100),
  }
}

export function startFrameMetrics(): () => void {
  let deltas: number[] = []
  let last: number | undefined
  let windowStart = performance.now()
  let raf = 0
  const tick = (now: number) => {
    if (last !== undefined && now - last < MAX_FRAME_MS) deltas.push(now - last)
    last = now
    if (now - windowStart >= FRAME_WINDOW_MS) {
      const summary = summarizeFrames(deltas)
      if (summary) send('ui.frames', { ...summary, window_ms: Math.round(now - windowStart) })
      deltas = []
      windowStart = now
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(raf)
}
