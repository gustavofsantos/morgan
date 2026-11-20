// Dev-only telemetry facade. Every branch is gated on `import.meta.env.DEV`, so the
// production bundle drops the `./telemetryDev` module entirely (nothing is forwarded).
export type TelemetryFields = Record<string, string | number | boolean>

/** Sends one named event with ids, counts and durations only. Never document text. */
export function reportEvent(name: string, fields: TelemetryFields = {}): void {
  if (import.meta.env.DEV) void import('./telemetryDev').then((dev) => dev.send(name, fields))
}

/** Reports frame-time summaries (median, p95, % over 16.7 ms) per window until stopped. */
export function startFrameMetrics(): () => void {
  if (!import.meta.env.DEV) return () => {}
  let stopped = false
  let stop = () => {}
  void import('./telemetryDev').then((dev) => {
    if (!stopped) stop = dev.startFrameMetrics()
  })
  return () => {
    stopped = true
    stop()
  }
}
