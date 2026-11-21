// Opening a board: load it, keep it fresh while it is open, and switch to another board.
// `load`, `flush`, `sync` and `frameMetrics` are provided by useBoard (and by tests).
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { BoardReplicas } from './replicas'

export type Loaded = { replicas: BoardReplicas; cursor: number }
export type LoaderContext = {
  replicas: BoardReplicas | null
  cursor: number
  /** The board to open next; null for the launch board. */
  boardId: string | null
  error: string
}

export const NOT_IN_TAURI = 'Running in a plain browser: start the app with `pnpm dev` from the repo root.'
export const SWITCH_FAILED = 'That board could not open. You are still on this board.'

export const boardLoaderMachine = setup({
  types: { context: {} as LoaderContext, events: {} as { type: 'SWITCH'; boardId: string } },
  guards: {
    insideApp: () => true,
    // A switch keeps the board on screen when it fails, so the first load's failure is terminal.
    isSwitching: ({ context }) => context.replicas !== null,
  },
  actors: {
    load: fromPromise<Loaded, { boardId: string | null }>(async () => {
      throw new Error('boardLoader: no load actor provided')
    }),
    flush: fromPromise<void, { replicas: BoardReplicas | null }>(async () => undefined),
    sync: fromCallback<{ type: 'UNUSED' }, { replicas: BoardReplicas | null; cursor: number }>(() => undefined),
    frameMetrics: fromCallback<{ type: 'UNUSED' }>(() => undefined),
  },
}).createMachine({
  id: 'boardLoader',
  context: { replicas: null, cursor: 0, boardId: null, error: '' },
  initial: 'start',
  states: {
    start: {
      always: [
        { guard: 'insideApp', target: 'loading' },
        { target: 'failed', actions: assign({ error: NOT_IN_TAURI }) },
      ],
    },
    loading: {
      invoke: {
        src: 'load',
        input: ({ context }) => ({ boardId: context.boardId }),
        onDone: { target: 'ready', actions: assign(({ event }) => ({ ...event.output, error: '' })) },
        onError: [
          { guard: 'isSwitching', target: 'ready', actions: assign({ boardId: null, error: SWITCH_FAILED }) },
          { target: 'failed', actions: assign(({ event }) => ({ error: String(event.error) })) },
        ],
      },
    },
    ready: {
      on: {
        SWITCH: { target: 'flushing', actions: assign(({ event }) => ({ boardId: event.boardId, error: '' })) },
      },
      invoke: [
        { src: 'sync', input: ({ context }) => ({ replicas: context.replicas, cursor: context.cursor }) },
        { src: 'frameMetrics' },
      ],
    },
    // Unsaved edits on the current board are stored before it is left, so a switch never drops them.
    flushing: {
      invoke: {
        src: 'flush',
        input: ({ context }) => ({ replicas: context.replicas }),
        onDone: { target: 'loading' },
        onError: { target: 'ready', actions: assign({ boardId: null, error: SWITCH_FAILED }) },
      },
    },
    failed: {},
  },
})
