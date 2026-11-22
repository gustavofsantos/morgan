// Save scheduling for the content replicas (documents and post-its). The screen never waits on
// this: a change is already applied locally; the machine only decides when to send it to the core.
// Board edits do not go through here: the scene store sends one batch per gesture.
//
// Throttle, not debounce: the first change opens a SAVE_WINDOW_MS window and the
// save fires when it closes, so a long drag still saves every window instead of
// only at the end. One save is in flight at a time; changes made meanwhile go
// into the next one. A failed save keeps the local changes, reports the error,
// and retries with backoff even if nothing else changes.
//
// `flush` is provided by the caller (see useBoard): it sends every content change not yet
// acknowledged, so a retry always carries the earlier changes too.
import { assign, fromCallback, fromPromise, setup } from 'xstate'

export const SAVE_WINDOW_MS = 100
const RETRY_BASE_MS = 500
const RETRY_MAX_MS = 10_000

export function retryDelay(failures: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS)
}

type Context = {
  /** A change arrived while a save was in flight. */
  changedWhileSaving: boolean
  /** Consecutive failed saves; 0 after a success. */
  failures: number
  /** Last save error, shown until a save succeeds. */
  error: string | null
}

type Events = { type: 'CHANGED' }

export const saveMachine = setup({
  types: { context: {} as Context, events: {} as Events },
  actors: {
    // Placeholder: sends CHANGED whenever the replica changes; useBoard provides it.
    changes: fromCallback<Events>(() => undefined),
    // Placeholder; useBoard and tests provide the real one.
    flush: fromPromise<void>(async () => {
      throw new Error('saveMachine: no flush actor provided')
    }),
  },
  delays: {
    window: SAVE_WINDOW_MS,
    retry: ({ context }) => retryDelay(context.failures),
  },
}).createMachine({
  id: 'save',
  context: { changedWhileSaving: false, failures: 0, error: null },
  invoke: { src: 'changes' },
  initial: 'idle',
  states: {
    idle: {
      on: { CHANGED: 'waiting' },
    },
    waiting: {
      // Further changes join this window.
      after: { window: 'saving' },
    },
    saving: {
      entry: assign({ changedWhileSaving: false }),
      on: { CHANGED: { actions: assign({ changedWhileSaving: true }) } },
      invoke: {
        src: 'flush',
        onDone: [
          { guard: ({ context }) => context.changedWhileSaving, target: 'waiting', actions: assign({ failures: 0, error: null }) },
          { target: 'idle', actions: assign({ failures: 0, error: null }) },
        ],
        onError: {
          target: 'failed',
          actions: assign(({ context, event }) => ({
            failures: context.failures + 1,
            error: event.error instanceof Error ? event.error.message : String(event.error),
          })),
        },
      },
    },
    failed: {
      // New changes wait for the retry; it sends them along with the failed ones.
      after: { retry: 'saving' },
    },
  },
})
