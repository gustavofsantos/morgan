// Opening the default board: load it, then keep it fresh while it is open.
// `load`, `sync` and `frameMetrics` are provided by useBoard (and by tests).
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { BoardReplicas } from './replicas'

export type Loaded = { replicas: BoardReplicas; cursor: number }
export type LoaderContext = { replicas: BoardReplicas | null; cursor: number; error: string }

export const NOT_IN_TAURI = 'Running in a plain browser: start the app with `pnpm dev` from the repo root.'

export const boardLoaderMachine = setup({
  types: { context: {} as LoaderContext },
  guards: { insideApp: () => true },
  actors: {
    load: fromPromise<Loaded>(async () => {
      throw new Error('boardLoader: no load actor provided')
    }),
    sync: fromCallback<{ type: 'UNUSED' }, { replicas: BoardReplicas | null; cursor: number }>(() => undefined),
    frameMetrics: fromCallback<{ type: 'UNUSED' }>(() => undefined),
  },
}).createMachine({
  id: 'boardLoader',
  context: { replicas: null, cursor: 0, error: '' },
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
        onDone: { target: 'ready', actions: assign(({ event }) => event.output) },
        onError: { target: 'failed', actions: assign(({ event }) => ({ error: String(event.error) })) },
      },
    },
    ready: {
      invoke: [
        { src: 'sync', input: ({ context }) => ({ replicas: context.replicas, cursor: context.cursor }) },
        { src: 'frameMetrics' },
      ],
    },
    failed: {},
  },
})
