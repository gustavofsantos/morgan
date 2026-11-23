// What a session looks like as its run events arrive: a pure fold over the core's events, a batcher
// that hands the UI at most one update per animation frame, and a machine that owns the subscription.
//
// Events are queued and applied together once per frame, in order. Streaming deltas of one item are
// merged while they wait, so a fast stream costs one update per frame, not one per token.
import { assign, fromCallback, setup } from 'xstate'
import type { ErrorKind, PartialText, Prompt, SessionEvent, SessionState, SessionSubscribe, SessionUsage, TranscriptItem, Usage } from './sessionCore'

export type SessionView = {
  /** Null until the snapshot arrives. */
  state: SessionState | null
  items: TranscriptItem[]
  /** Text still streaming, by item id. */
  partial: Record<string, string>
  /** Tool calls that have started and not finished. */
  tools: string[]
  usage: Usage | null
  /** The session's token totals, from the snapshot and then each request. */
  totals: SessionUsage | null
  /** Set while the run waits to ask an unreachable model again. */
  retrying: { attempt: number; attempts: number } | null
  /** True while the run summarizes older items before its next request. */
  compacting: boolean
  /** Follow-ups waiting behind the run, oldest first. */
  queued: Prompt[]
  /** Queued follow-ups that a stop cancelled. */
  cancelled: Prompt[]
  error: { message: string; kind: ErrorKind | null } | null
  /** Set when the stream ended or could not start. */
  closed: boolean
}

export const emptySessionView: SessionView = { state: null, items: [], partial: {}, tools: [], usage: null, totals: null, retrying: null, compacting: false, queued: [], cancelled: [], error: null, closed: false }

const partialRecord = (partial: readonly PartialText[]) => Object.fromEntries(partial.map((p) => [p.item_id, p.text]))

/** Events about the run in flight that touch one field each: tools, usage and retries. */
type RunDetail = Extract<SessionEvent, { type: 'tool_started' | 'tool_finished' | 'usage' | 'session_usage' | 'retrying' | 'compacting' }>

function applyRunDetail(view: SessionView, event: RunDetail): SessionView {
  switch (event.type) {
    case 'tool_started':
      return { ...view, tools: [...view.tools, event.call_id] }
    case 'tool_finished':
      return { ...view, tools: view.tools.filter((id) => id !== event.call_id) }
    case 'usage':
      return { ...view, usage: event.usage }
    case 'session_usage':
      return { ...view, totals: event.usage }
    case 'retrying':
      return { ...view, retrying: { attempt: event.attempt, attempts: event.attempts } }
    case 'compacting':
      return { ...view, compacting: true }
  }
}

/** A stored item: it takes its index, ends its streamed text, and shows the model answered. */
function completeItem(view: SessionView, index: number, item: TranscriptItem): SessionView {
  const items = view.items.slice()
  items[index] = item
  const completed = 'Assistant' in item && 'Text' in item.Assistant ? item.Assistant.Text.item_id : null
  if (completed === null || !(completed in view.partial)) return { ...view, items, retrying: null, compacting: false }
  const { [completed]: _done, ...partial } = view.partial
  return { ...view, items, partial, retrying: null, compacting: false }
}

export function applySessionEvent(view: SessionView, event: SessionEvent): SessionView {
  switch (event.type) {
    case 'snapshot':
      return { ...emptySessionView, state: event.state, items: event.items, partial: partialRecord(event.partial), queued: event.queued, totals: event.usage ?? null }
    case 'state': {
      // A new run starts clean; a finished one has nothing left streaming.
      if (event.state === 'running') return { ...view, state: 'running', error: null, cancelled: [], tools: [], retrying: null, compacting: false }
      return { ...view, state: event.state, partial: {}, tools: [], retrying: null, compacting: false }
    }
    case 'text_delta':
      return { ...view, retrying: null, partial: { ...view.partial, [event.item_id]: (view.partial[event.item_id] ?? '') + event.text } }
    case 'item_completed':
      return completeItem(view, event.index, event.item)
    case 'follow_up_queued':
      return { ...view, queued: [...view.queued, event.prompt] }
    case 'follow_up_started':
      return { ...view, queued: view.queued.slice(1) }
    case 'follow_up_cancelled':
      return { ...view, queued: view.queued.slice(1), cancelled: [...view.cancelled, event.prompt] }
    case 'error':
      return { ...view, error: { message: event.message, kind: event.kind } }
    default:
      return applyRunDetail(view, event)
  }
}

export const applySessionEvents = (view: SessionView, events: readonly SessionEvent[]): SessionView => events.reduce(applySessionEvent, view)

export type FrameScheduler = {
  requestFrame: (callback: () => void) => number
  cancelFrame: (id: number) => void
  setTimer: (callback: () => void, ms: number) => number
  clearTimer: (id: number) => void
}

/** A hidden tab or minimized WebView stops animation frames; this long after queuing, flush anyway. */
export const HIDDEN_FLUSH_MS = 250

export const browserScheduler: FrameScheduler = {
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (callback, ms) => window.setTimeout(callback, ms),
  clearTimer: (id) => window.clearTimeout(id),
}

/**
 * Queues events and flushes them together at the next frame (or after `HIDDEN_FLUSH_MS` if no frame
 * comes). Consecutive deltas of the same item merge while they wait, so the queue stays small.
 */
export function createFrameBatcher(scheduler: FrameScheduler, flush: (events: SessionEvent[]) => void) {
  let queue: SessionEvent[] = []
  let frame: number | null = null
  let timer: number | null = null
  const run = () => {
    if (frame !== null) scheduler.cancelFrame(frame)
    if (timer !== null) scheduler.clearTimer(timer)
    frame = null
    timer = null
    const batch = queue
    queue = []
    if (batch.length > 0) flush(batch)
  }
  return {
    push(event: SessionEvent) {
      const last = queue.at(-1)
      if (event.type === 'text_delta' && last?.type === 'text_delta' && last.item_id === event.item_id) {
        queue[queue.length - 1] = { ...last, text: last.text + event.text }
      } else {
        queue.push(event)
      }
      if (frame === null) {
        frame = scheduler.requestFrame(run)
        timer = scheduler.setTimer(run, HIDDEN_FLUSH_MS)
      }
    },
    /** Delivers what is queued now, so the end of a stream never overtakes its events. */
    flush: run,
    /** Drops what is queued, for when the subscription ends. */
    stop() {
      if (frame !== null) scheduler.cancelFrame(frame)
      if (timer !== null) scheduler.clearTimer(timer)
      frame = null
      timer = null
      queue = []
    },
  }
}

export type SessionStreamInput = {
  sessionId: string
  subscribe: SessionSubscribe
  scheduler?: FrameScheduler
  /** Reports the time from a run's first delta arriving to the frame that shows it. */
  report?: (name: string, fields: Record<string, number>) => void
  now?: () => number
}

type Events = { type: 'EVENTS'; events: SessionEvent[] } | { type: 'CLOSED'; failed: boolean }
type Context = { input: SessionStreamInput; view: SessionView }

export const sessionStreamMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as SessionStreamInput },
  actors: {
    stream: fromCallback<Events, SessionStreamInput>(({ input, sendBack }) => {
      const now = input.now ?? (() => performance.now())
      let firstDeltaAt: number | null = null
      let painted = false
      const batcher = createFrameBatcher(input.scheduler ?? browserScheduler, (events) => {
        sendBack({ type: 'EVENTS', events })
        if (firstDeltaAt !== null && events.some((event) => event.type === 'text_delta')) {
          input.report?.('ui.session_first_paint', { duration_ms: Math.round(now() - firstDeltaAt) })
          firstDeltaAt = null
          painted = true
        }
      })
      let open = true
      let unsubscribe = () => {}
      try {
        unsubscribe = input.subscribe(
          input.sessionId,
          (event) => {
            if (!open) return
            if (event.type === 'text_delta') {
              if (!painted) firstDeltaAt ??= now()
            } else if (event.type === 'state' || event.type === 'snapshot') {
              // A new run is timed again from its own first delta.
              firstDeltaAt = null
              painted = false
            }
            batcher.push(event)
          },
          (error) => {
            if (!open) return
            batcher.flush()
            sendBack({ type: 'CLOSED', failed: error !== undefined })
          },
        )
      } catch {
        sendBack({ type: 'CLOSED', failed: true })
      }
      return () => {
        open = false
        batcher.stop()
        unsubscribe()
      }
    }),
  },
}).createMachine({
  id: 'sessionStream',
  context: ({ input }) => ({ input, view: emptySessionView }),
  invoke: { src: 'stream', input: ({ context }) => context.input },
  on: {
    EVENTS: { actions: assign({ view: ({ context, event }) => applySessionEvents(context.view, event.events) }) },
    CLOSED: { actions: assign({ view: ({ context }) => ({ ...context.view, closed: true }) }) },
  },
})
