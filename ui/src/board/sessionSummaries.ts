// What the board knows about its session nodes: each session's title and run state. Run state
// lives in the store, not in the board doc, so a machine polls it for the sessions on screen.
// The read is injected, so the machine runs without the core in tests.
import { assign, fromCallback, setup } from 'xstate'
import type { SessionState, SessionSummary } from '../session/sessionCore'

export type SessionLabel = 'Ready' | 'Running' | 'Stopped' | 'Failed' | 'Interrupted' | 'Paused'

/** The caption under the orb. An idle or completed session is ready for a message. */
export function runLabel(state: SessionState | undefined): SessionLabel {
  switch (state) {
    case 'running': return 'Running'
    case 'stopped': return 'Stopped'
    case 'failed': return 'Failed'
    case 'interrupted': return 'Interrupted'
    case 'paused': return 'Paused'
    default: return 'Ready'
  }
}

export type SessionSummariesInput = {
  read: (ids: string[]) => Promise<SessionSummary[]>
  /** The ids of the board's session nodes now, and a way to hear when they may have changed. */
  sessionIds: () => string[]
  subscribe: (listener: () => void) => () => void
  intervalMs?: number
}

type Context = {
  summaries: Record<string, SessionSummary>
  input: SessionSummariesInput
}

type Event = { type: 'LOADED'; summaries: SessionSummary[] }

export const DEFAULT_SESSION_INTERVAL_MS = 1000

const sameSummary = (a: SessionSummary | undefined, b: SessionSummary) => a?.title === b.title && a.state === b.state

/** The loaded summaries, keeping every unchanged object so memoized nodes do not re-render. */
export function mergeSummaries(current: Record<string, SessionSummary>, loaded: readonly SessionSummary[]): Record<string, SessionSummary> {
  const next: Record<string, SessionSummary> = {}
  for (const summary of loaded) next[summary.id] = sameSummary(current[summary.id], summary) ? (current[summary.id] ?? summary) : summary
  const keys = Object.keys(next)
  return keys.length === Object.keys(current).length && keys.every((id) => next[id] === current[id]) ? current : next
}

export const sessionSummariesMachine = setup({
  types: { context: {} as Context, events: {} as Event, input: {} as SessionSummariesInput },
  actors: {
    watch: fromCallback<Event, SessionSummariesInput>(({ input, sendBack }) => {
      let busy = false
      // A poll asked for while one is in flight runs as soon as it ends: the in-flight read has the
      // old ids, so a session node added meanwhile would otherwise lose its summary until a tick.
      let again = false
      let stopped = false
      let last = ''
      const poll = async (force: boolean): Promise<void> => {
        const ids = input.sessionIds()
        if (ids.length === 0) return
        if (busy) {
          again = true
          return
        }
        // A board change that leaves the sessions alone waits for the next tick.
        const key = ids.join()
        if (!force && key === last) return
        last = key
        busy = true
        try {
          const summaries = await input.read(ids)
          if (!stopped) sendBack({ type: 'LOADED', summaries })
        } catch {
          last = ''
        } finally {
          busy = false
        }
        if (again && !stopped) {
          again = false
          return poll(false)
        }
      }
      const unsubscribe = input.subscribe(() => void poll(false))
      void poll(true)
      const timer = window.setInterval(() => void poll(true), input.intervalMs ?? DEFAULT_SESSION_INTERVAL_MS)
      return () => {
        stopped = true
        unsubscribe()
        window.clearInterval(timer)
      }
    }),
  },
}).createMachine({
  id: 'sessionSummaries',
  context: ({ input }) => ({ summaries: {}, input }),
  invoke: { src: 'watch', input: ({ context }) => context.input },
  on: {
    LOADED: { actions: assign({ summaries: ({ context, event }) => mergeSummaries(context.summaries, event.summaries) }) },
  },
})
