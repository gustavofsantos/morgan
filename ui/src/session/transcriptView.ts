// Pure reads of a session view for the workspace: how each tool call ended, whether the run is
// waiting on the model, and what a failed run offers. Kept apart from the component so each is
// computed once per change and tested without the DOM.
import type { ErrorKind, SessionState, ToolOutcome, TranscriptItem } from './sessionCore'
import type { SessionView } from './sessionStream'

export type ToolStatus = 'running' | 'error' | 'done' | 'interrupted'

/** How each answered call ended, by call id: its result or its error. One pass over the items. */
export function toolOutcomes(items: readonly TranscriptItem[]): ReadonlyMap<string, ToolOutcome> {
  const outcomes = new Map<string, ToolOutcome>()
  for (const item of items) {
    if ('ToolResult' in item) outcomes.set(item.ToolResult.call_id, item.ToolResult.outcome)
  }
  return outcomes
}

/** A call's status: running while its tool runs or its result is due, interrupted if the run ended without one. */
export function toolStatus(callId: string, outcomes: ReadonlyMap<string, ToolOutcome>, running: readonly string[], state: SessionState | null): ToolStatus {
  if (running.includes(callId)) return 'running'
  const outcome = outcomes.get(callId)
  if (outcome) return 'Error' in outcome ? 'error' : 'done'
  return state === 'running' ? 'running' : 'interrupted'
}

/**
 * True while a run waits on the model: nothing streams, no tool runs, and the last item is one the
 * model must answer (or there is none yet). A compaction is followed by the request it made room for.
 */
export function awaitingModel(view: Pick<SessionView, 'state' | 'items' | 'partial' | 'tools'>): boolean {
  if (view.state !== 'running' || view.tools.length > 0) return false
  for (const _ in view.partial) return false
  const last = view.items.at(-1)
  return last === undefined || 'User' in last || 'ToolResult' in last || 'Compaction' in last
}

/** What a failed or paused run offers. The core words the error; the kind only picks the way out. */
export type Recovery = {
  /** The action to put first, if any. Signing in and plan access happen in Settings → Connections. */
  primary: 'manage_usage' | 'settings' | 'continue' | null
  /** Whether running the stored transcript again can help a failed run. */
  retry: boolean
  /** Whether a paused run offers Continue after its primary action. Never automatic. */
  resume: boolean
  /** A short provider-neutral hint shown after the core's message. */
  hint: string | null
}

export function recovery(kind: ErrorKind | null): Recovery {
  switch (kind) {
    case 'usage_limit':
      return { primary: 'manage_usage', retry: false, resume: true, hint: 'Queued messages wait. Continue once the plan has usage again.' }
    case 'budget':
      return { primary: 'continue', retry: false, resume: false, hint: null }
    case 'signed_out':
      return { primary: 'settings', retry: true, resume: false, hint: 'Sign in again in Settings, then retry.' }
    case 'plan_disabled':
      return { primary: 'settings', retry: true, resume: false, hint: 'Turn on plan usage in Settings, then retry.' }
    case 'retryable':
    case 'stream_interrupted':
      return { primary: null, retry: true, resume: false, hint: 'Check your connection, then retry.' }
    case 'not_eligible':
    case 'unsupported_capability':
      return { primary: null, retry: false, resume: false, hint: null }
    default:
      return { primary: null, retry: true, resume: false, hint: null }
  }
}

/** The line shown while the run waits on the model: working, compacting, or waiting to ask again. */
export function pendingLine(name: string, { retrying, compacting }: Pick<SessionView, 'retrying' | 'compacting'>): string {
  if (retrying) return `Can't reach the model. Trying again (${retrying.attempt} of ${retrying.attempts})…`
  if (compacting) return 'Compacting the conversation to fit the model’s context…'
  return `${name} is working…`
}

/** How far Page Up or Page Down moves the transcript: most of a screen, keeping a line of context. */
export function pageScroll(key: string, scroller: Pick<HTMLElement, 'clientHeight'> | null): number | null {
  if (!scroller || (key !== 'PageUp' && key !== 'PageDown')) return null
  const distance = Math.max(40, scroller.clientHeight - 40)
  return key === 'PageUp' ? -distance : distance
}
