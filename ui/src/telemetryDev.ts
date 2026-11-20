// Forwards UI events to the Rust sink through the `telemetry_log` command. Dev only: see telemetry.ts.
import { coreAvailable, invokeCore } from './transport'
import type { TelemetryFields } from './telemetry'
import { summarizeFrames, type FrameSummary } from './perf/frameStats'

const FLUSH_INTERVAL_MS = 1000
const FRAME_WINDOW_MS = 5000
/** A gap this long is a hidden tab or a pause, not a slow frame. */
const MAX_FRAME_MS = 1000

type Event = { name: string; fields: TelemetryFields }

let pending: Event[] = []
let timer: number | undefined

export function send(name: string, fields: TelemetryFields): void {
  if (!coreAvailable()) return
  pending.push({ name, fields })
  timer ??= window.setTimeout(flush, FLUSH_INTERVAL_MS)
}

function flush(): void {
  timer = undefined
  const events = pending
  pending = []
  if (events.length > 0) invokeCore('telemetry_log', { events }).catch(() => {})
}

export type FrameWindow = FrameSummary & { window_ms: number }
export type FrameMetricsOptions = {
  /** Length of one summary window. Default: 5 s. */
  windowMs?: number
  /** Called with each non-empty window; the perf overlay uses this. */
  onWindow?: (window: FrameWindow) => void
  /** Send each window as a `ui.frames` event. Default: true. */
  report?: boolean
}

/** Samples frame deltas with rAF and summarises them per window until the returned function runs. */
export function startFrameMetrics({ windowMs = FRAME_WINDOW_MS, onWindow, report = true }: FrameMetricsOptions = {}): () => void {
  let deltas: number[] = []
  let last: number | undefined
  let windowStart = performance.now()
  let raf = 0
  const tick = (now: number) => {
    if (last !== undefined && now - last < MAX_FRAME_MS) deltas.push(now - last)
    last = now
    if (now - windowStart >= windowMs) {
      const summary = summarizeFrames(deltas)
      if (summary) {
        const window = { ...summary, window_ms: Math.round(now - windowStart) }
        if (report) send('ui.frames', window)
        onWindow?.(window)
      }
      deltas = []
      windowStart = now
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(raf)
}
