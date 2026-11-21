// Opening a board: load it, keep it fresh while it is open, switch to another board, and leave for
// Home. `load`, `flush`, `sync`, `shortcut` and `frameMetrics` are provided by useBoard (and by tests).
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { BoardReplicas } from './replicas'

export type Loaded = { replicas: BoardReplicas; cursor: number }
export type LoaderContext = {
  replicas: BoardReplicas | null
  cursor: number
  /** The board to open next; null for the launch board. */
  boardId: string | null
  /** The load in flight came from Home, so a failed open returns there. */
  fromHome: boolean
  error: string
}

export const NOT_IN_TAURI = 'Running in a plain browser: start the app with `pnpm dev` from the repo root.'
export const SWITCH_FAILED = 'That board could not open. You are still on this board.'
export const HOME_FAILED = 'Home could not be shown. You are still on this board.'
export const HOME_OPEN_FAILED = 'That board could not open. You are in Whiteboards.'

export const boardLoaderMachine = setup({
  types: {
    context: {} as LoaderContext,
    events: {} as { type: 'SWITCH'; boardId: string } | { type: 'HOME' } | { type: 'KNOWLEDGE' },
  },
  guards: {
    insideApp: () => true,
    // A switch keeps the board on screen when it fails, so the first load's failure is terminal.
    isSwitching: ({ context }) => context.replicas !== null,
    fromHome: ({ context }) => context.fromHome,
  },
  actors: {
    load: fromPromise<Loaded, { boardId: string | null }>(async () => {
      throw new Error('boardLoader: no load actor provided')
    }),
    flush: fromPromise<void, { replicas: BoardReplicas | null }>(async () => undefined),
    sync: fromCallback<{ type: 'UNUSED' }, { replicas: BoardReplicas | null; cursor: number }>(() => undefined),
    shortcut: fromCallback<{ type: 'HOME' }>(() => undefined),
    frameMetrics: fromCallback<{ type: 'UNUSED' }>(() => undefined),
  },
}).createMachine({
  id: 'boardLoader',
  context: { replicas: null, cursor: 0, boardId: null, fromHome: false, error: '' },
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
        onDone: { target: 'ready', actions: assign(({ event }) => ({ ...event.output, error: '', fromHome: false })) },
        onError: [
          { guard: 'fromHome', target: 'home', actions: assign({ boardId: null, error: HOME_OPEN_FAILED }) },
          { guard: 'isSwitching', target: 'ready', actions: assign({ boardId: null, error: SWITCH_FAILED }) },
          { target: 'failed', actions: assign(({ event }) => ({ error: String(event.error) })) },
        ],
      },
    },
    ready: {
      on: {
        SWITCH: { target: 'flushing', actions: assign(({ event }) => ({ boardId: event.boardId, error: '', fromHome: false })) },
        HOME: 'flushingHome',
      },
      invoke: [
        { src: 'sync', input: ({ context }) => ({ replicas: context.replicas, cursor: context.cursor }) },
        { src: 'shortcut' },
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
    flushingHome: {
      invoke: {
        src: 'flush',
        input: ({ context }) => ({ replicas: context.replicas }),
        onDone: { target: 'home', actions: assign({ boardId: null, error: '' }) },
        onError: { target: 'ready', actions: assign({ error: HOME_FAILED }) },
      },
    },
    // Whiteboards: the board's replicas stay in context (already stored), but nothing syncs.
    home: {
      on: {
        SWITCH: { target: 'loading', actions: assign(({ event }) => ({ boardId: event.boardId, error: '', fromHome: true })) },
        KNOWLEDGE: { target: 'knowledge', actions: assign({ error: '' }) },
      },
    },
    // Knowledge: like Whiteboards, nothing syncs. A board opened from here that fails to open
    // returns to Whiteboards with the notice.
    knowledge: {
      on: {
        SWITCH: { target: 'loading', actions: assign(({ event }) => ({ boardId: event.boardId, error: '', fromHome: true })) },
        HOME: { target: 'home', actions: assign({ error: '' }) },
      },
    },
    failed: {},
  },
})
