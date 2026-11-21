// Whiteboards: the boards list, the nav filter and tag tree, the row menu and inline rename. It
// reloads when the store changes while Home is open, from any writer (MCP included). The core
// calls are actors (homeCore.ts provides them), so this machine runs without the DOM.
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import { ALL_BOARDS, type HomeData, type HomeFilter } from './homeList'

export const NEW_BOARD_TITLE = 'New whiteboard'

/** A board change from the Home screen. Each one is followed by a reload of the whole list. */
export type HomeCommand =
  | { kind: 'create' }
  | { kind: 'rename'; boardId: string; title: string }
  | { kind: 'pin'; boardId: string; pinned: boolean }
  | { kind: 'archive'; boardId: string; archived: boolean }
  | { kind: 'duplicate'; boardId: string }
  | { kind: 'tag'; boardId: string; tagId: string }
  | { kind: 'untag'; boardId: string; tagId: string }

export type HomeContext = {
  data: HomeData
  filter: HomeFilter
  /** Tag ids whose children are hidden in the nav. Every tag starts expanded. */
  collapsed: string[]
  /** The board whose row menu is open. */
  menuFor: string | null
  renamingId: string | null
  /** The board whose tags are being edited on its row, if any. */
  tagEditFor: string | null
  pending: HomeCommand | null
  /** A change arrived during a load, so the list is loaded again once it lands. */
  dirty: boolean
  error: string
  /** Opens a board, after a create. The loader switches boards; Home does not know how. */
  openBoard: (boardId: string) => void
}

export type HomeEvent =
  | { type: 'CHANGED' }
  | { type: 'COMMAND'; command: HomeCommand }
  | { type: 'FILTER'; filter: HomeFilter }
  | { type: 'TOGGLE_TAG'; tagId: string }
  | { type: 'MENU'; boardId: string | null }
  | { type: 'RENAME_START'; boardId: string }
  | { type: 'RENAME_CANCEL' }
  | { type: 'TAGS_START'; boardId: string }
  | { type: 'TAGS_CANCEL' }
  | { type: 'RETRY' }

export const EMPTY_HOME: HomeData = { boards: [], tags: [], tagsByBoard: new Map(), untagged: new Set(), loadedAt: 0 }

type Loaded = { data: HomeData; createdId: string | null }

export const homeMachine = setup({
  types: {
    context: {} as HomeContext,
    events: {} as HomeEvent,
    input: {} as { openBoard: (boardId: string) => void },
  },
  guards: {
    dirty: ({ context }) => context.dirty,
  },
  actors: {
    load: fromPromise<HomeData>(async () => EMPTY_HOME),
    run: fromPromise<Loaded, HomeCommand>(async () => ({ data: EMPTY_HOME, createdId: null })),
    // Fires once when watching starts and then whenever the store's change sequence moves.
    watch: fromCallback<HomeEvent>(() => undefined),
  },
}).createMachine({
  id: 'home',
  context: ({ input }) => ({
    data: EMPTY_HOME,
    filter: ALL_BOARDS,
    collapsed: [],
    menuFor: null,
    renamingId: null,
    tagEditFor: null,
    pending: null,
    dirty: false,
    error: '',
    openBoard: input.openBoard,
  }),
  invoke: { src: 'watch' },
  initial: 'loading',
  on: {
    FILTER: { actions: assign({ filter: ({ event }) => event.filter, menuFor: null, renamingId: null }) },
    TOGGLE_TAG: {
      actions: assign({
        collapsed: ({ context, event }) =>
          context.collapsed.includes(event.tagId)
            ? context.collapsed.filter((id) => id !== event.tagId)
            : [...context.collapsed, event.tagId],
      }),
    },
    MENU: { actions: assign({ menuFor: ({ event }) => event.boardId }) },
    RENAME_START: { actions: assign({ renamingId: ({ event }) => event.boardId, menuFor: null, error: '' }) },
    RENAME_CANCEL: { actions: assign({ renamingId: null }) },
    TAGS_START: { actions: assign({ tagEditFor: ({ event }) => event.boardId, menuFor: null, renamingId: null, error: '' }) },
    TAGS_CANCEL: { actions: assign({ tagEditFor: null }) },
  },
  states: {
    loading: {
      on: { CHANGED: { actions: assign({ dirty: true }) } },
      invoke: {
        src: 'load',
        onDone: [
          { guard: 'dirty', target: 'refreshing', actions: [assign({ data: ({ event }) => event.output, dirty: false, error: '' })], reenter: true },
          { target: 'ready', actions: assign({ data: ({ event }) => event.output, error: '' }) },
        ],
        onError: { target: 'ready', actions: assign({ error: ({ event }) => String(event.error) }) },
      },
    },
    ready: {
      on: {
        CHANGED: { target: 'refreshing', actions: assign({ dirty: false }) },
        COMMAND: { target: 'running', actions: assign({ pending: ({ event }) => event.command, error: '' }) },
        // Reloads the list after a load that failed. The error stays until the next load lands.
        RETRY: { target: 'loading' },
      },
    },
    refreshing: {
      on: { CHANGED: { actions: assign({ dirty: true }) } },
      invoke: {
        src: 'load',
        onDone: [
          { guard: 'dirty', target: 'refreshing', actions: [assign({ data: ({ event }) => event.output, dirty: false, error: '' })], reenter: true },
          { target: 'ready', actions: assign({ data: ({ event }) => event.output, error: '' }) },
        ],
        onError: { target: 'ready', actions: assign({ error: ({ event }) => String(event.error) }) },
      },
    },
    running: {
      on: { CHANGED: { actions: assign({ dirty: true }) } },
      invoke: {
        src: 'run',
        input: ({ context }) => context.pending as HomeCommand,
        onDone: [
          {
            guard: 'dirty',
            target: 'refreshing',
            actions: [
              assign({ data: ({ event }) => event.output.data, dirty: false, pending: null, renamingId: null, menuFor: null, error: '' }),
              ({ context, event }) => {
                if (event.output.createdId) context.openBoard(event.output.createdId)
              },
            ],
            reenter: true,
          },
          {
            target: 'ready',
            actions: [
              assign({ data: ({ event }) => event.output.data, pending: null, renamingId: null, menuFor: null, error: '' }),
              ({ context, event }) => {
                if (event.output.createdId) context.openBoard(event.output.createdId)
              },
            ],
          },
        ],
        onError: { target: 'ready', actions: assign({ pending: null, error: ({ event }) => String(event.error) }) },
      },
    },
  },
})
