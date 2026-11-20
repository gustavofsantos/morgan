// Pure frame-time statistics shared by the dev frame sampler (telemetryDev.ts) and the perf overlay.
export const FRAME_BUDGET_MS = 1000 / 60

export type FrameSummary = { frames: number; median_ms: number; p95_ms: number; over_budget_pct: number }

const round = (value: number) => Math.round(value * 100) / 100

/** Median, p95 and the share of frames over the 60 fps budget. Null when there are no frames. */
export function summarizeFrames(deltas: number[]): FrameSummary | null {
  if (deltas.length === 0) return null
  const sorted = deltas.toSorted((a, b) => a - b)
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]
  const over = deltas.filter((delta) => delta > FRAME_BUDGET_MS).length
  return {
    frames: deltas.length,
    median_ms: round(at(0.5)),
    p95_ms: round(at(0.95)),
    over_budget_pct: round((over / deltas.length) * 100),
  }
}

/** One line for the overlay, e.g. `120 frames · median 8.2 ms · p95 14.1 ms · 0% over 16.7 ms`. */
export function formatFrameSummary(summary: FrameSummary): string {
  return `${summary.frames} frames · median ${summary.median_ms} ms · p95 ${summary.p95_ms} ms · ${summary.over_budget_pct}% over 16.7 ms`
}
