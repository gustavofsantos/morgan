// The board switcher behind the title chip: list boards, and create, rename, pin, archive or
// unarchive one. Opening a board is not here: the chip hands it to the board loader.
// `list` and `run` are provided by BoardSwitcher.tsx; tests provide their own.
import { assign, fromPromise, setup } from 'xstate'
import type { BoardInfo } from './core'

export type BoardCommand =
  | { kind: 'create'; title: string }
  | { kind: 'rename'; boardId: string; title: string }
  | { kind: 'pin'; boardId: string; pinned: boolean }
  | { kind: 'archive'; boardId: string; archived: boolean }

export type SwitcherContext = {
  boards: BoardInfo[]
  /** The command in flight, while running. */
  pending: BoardCommand | null
  /** The board whose name is being edited inline, if any. */
  renamingId: string | null
  error: string
}

type SwitcherEvent =
  | { type: 'OPEN' }
  | { type: 'CLOSE' }
  | { type: 'RENAME_START'; boardId: string }
  | { type: 'RENAME_CANCEL' }
  | { type: 'COMMAND'; command: BoardCommand }

export const boardSwitcherMachine = setup({
  types: {
    context: {} as SwitcherContext,
    events: {} as SwitcherEvent,
  },
  actors: {
    list: fromPromise<BoardInfo[], void>(async () => []),
    run: fromPromise<BoardInfo[], BoardCommand>(async () => []),
  },
}).createMachine({
  id: 'boardSwitcher',
  context: { boards: [], pending: null, renamingId: null, error: '' },
  initial: 'closed',
  states: {
    closed: {
      on: { OPEN: 'open' },
    },
    open: {
      initial: 'listing',
      on: {
        CLOSE: { target: 'closed', actions: assign({ renamingId: null, error: '' }) },
      },
      states: {
        listing: {
          invoke: {
            src: 'list',
            onDone: { target: 'idle', actions: assign({ boards: ({ event }) => event.output, error: '' }) },
            onError: { target: 'idle', actions: assign({ error: ({ event }) => String(event.error) }) },
          },
        },
        idle: {
          on: {
            COMMAND: { target: 'running', actions: assign({ pending: ({ event }) => event.command, error: '' }) },
            RENAME_START: { actions: assign({ renamingId: ({ event }) => event.boardId }) },
            RENAME_CANCEL: { actions: assign({ renamingId: null }) },
          },
        },
        running: {
          invoke: {
            src: 'run',
            input: ({ context }) => context.pending as BoardCommand,
            onDone: {
              target: 'idle',
              actions: assign({ boards: ({ event }) => event.output, pending: null, renamingId: null, error: '' }),
            },
            onError: {
              target: 'idle',
              actions: assign({ pending: null, error: ({ event }) => String(event.error) }),
            },
          },
        },
      },
    },
  },
})

/** Pinned boards first, then the rest; each group keeps the core's order (oldest first). */
export function sortBoards(boards: BoardInfo[]): BoardInfo[] {
  return boards.toSorted((a, b) => Number(b.pinned) - Number(a.pinned))
}
