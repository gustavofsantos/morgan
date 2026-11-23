// The board's "Removed" list: notes deleted from it and documents removed from it, each with
// Restore. Restoring goes through the core; the board's change poll then shows the node again.
// `list` and `restore` are provided by RemovedList.tsx; tests provide their own.
import { assign, fromPromise, setup } from 'xstate'
import type { RemovedItem } from './core'

export type RemovedListContext = {
  boardId: string
  items: RemovedItem[]
  /** The node being restored. */
  restoring: string | null
  error: string
}

export type RemovedListEvent = { type: 'OPEN' } | { type: 'CLOSE' } | { type: 'RESTORE'; nodeId: string }

export const removedListMachine = setup({
  types: {
    context: {} as RemovedListContext,
    events: {} as RemovedListEvent,
    input: {} as { boardId: string },
  },
  actors: {
    list: fromPromise<RemovedItem[], { boardId: string }>(async () => []),
    restore: fromPromise<void, { boardId: string; nodeId: string }>(async () => undefined),
  },
}).createMachine({
  id: 'removedList',
  context: ({ input }) => ({ boardId: input.boardId, items: [], restoring: null, error: '' }),
  initial: 'closed',
  states: {
    closed: { on: { OPEN: 'open' } },
    open: {
      initial: 'loading',
      on: { CLOSE: { target: 'closed', actions: assign({ error: '' }) } },
      states: {
        loading: {
          invoke: {
            src: 'list',
            input: ({ context }) => ({ boardId: context.boardId }),
            onDone: { target: 'idle', actions: assign({ items: ({ event }) => event.output, error: '' }) },
            onError: { target: 'idle', actions: assign({ error: ({ event }) => String(event.error) }) },
          },
        },
        idle: {
          on: { RESTORE: { target: 'restoring', actions: assign({ restoring: ({ event }) => event.nodeId, error: '' }) } },
        },
        restoring: {
          invoke: {
            src: 'restore',
            input: ({ context }) => ({ boardId: context.boardId, nodeId: context.restoring ?? '' }),
            onDone: { target: 'loading', actions: assign({ restoring: null }) },
            onError: { target: 'idle', actions: assign({ restoring: null, error: ({ event }) => String(event.error) }) },
          },
        },
      },
    },
  },
})
