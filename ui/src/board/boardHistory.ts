// The board's History panel (#154): list its batches newest first, open one as a read-only version,
// go back to now, restore a version (one new batch in the core) and undo that restore.
// `list`, `openVersion` and `restore` are provided by BoardScreen.tsx; tests provide their own.
import { assign, fromPromise, setup } from 'xstate'
import type { HistoryEntry, HistoryPage } from './core'
import type { OpenBoard } from './openBoard'

type SeqRange = { seqFirst: number; seqLast: number }

export type BoardHistoryContext = {
  boardId: string
  entries: HistoryEntry[]
  /** Pass as `before` for older entries; null once the first batch is listed. */
  nextBefore: number | null
  /** The entry whose version is open (or opening). */
  selected: HistoryEntry | null
  /** The board as of `selected`, read-only. */
  version: OpenBoard | null
  /** The last restore's batch, so it can be undone; null when there is none to undo. */
  restored: SeqRange | null
  /** The clock the panel labels days and the banner its time with, read when the panel opens and on each select. */
  now: number
  error: string
}

export type BoardHistoryEvent =
  | { type: 'OPEN' }
  | { type: 'CLOSE' }
  | { type: 'MORE' }
  | { type: 'SELECT'; entry: HistoryEntry }
  | { type: 'BACK_TO_NOW' }
  | { type: 'RESTORE' }
  | { type: 'UNDO_RESTORE' }

const nowShown = { selected: null, version: null } as const

export const boardHistoryMachine = setup({
  types: {
    context: {} as BoardHistoryContext,
    events: {} as BoardHistoryEvent,
    input: {} as { boardId: string },
  },
  actors: {
    list: fromPromise<HistoryPage, { boardId: string; before?: number | undefined }>(async () => ({ entries: [], nextBefore: null })),
    openVersion: fromPromise<OpenBoard, { boardId: string; atSeq: number }>(async () => {
      throw new Error('openVersion is not provided')
    }),
    restore: fromPromise<SeqRange | null, { boardId: string; atSeq: number }>(async () => null),
  },
  actions: {
    select: assign({ selected: ({ event }) => (event.type === 'SELECT' ? event.entry : null), now: () => Date.now(), error: '' }),
    backToNow: assign({ ...nowShown, error: '' }),
    fail: assign({ error: ({ event }) => String((event as { error?: unknown }).error) }),
  },
}).createMachine({
  id: 'boardHistory',
  context: ({ input }) => ({ boardId: input.boardId, entries: [], nextBefore: null, ...nowShown, restored: null, now: 0, error: '' }),
  initial: 'closed',
  states: {
    closed: { on: { OPEN: 'open' } },
    open: {
      initial: 'loading',
      entry: assign({ now: () => Date.now() }),
      // Closing the panel also goes back to now.
      on: { CLOSE: { target: 'closed', actions: assign({ ...nowShown, restored: null, error: '' }) } },
      states: {
        loading: {
          invoke: {
            src: 'list',
            input: ({ context }) => ({ boardId: context.boardId }),
            onDone: { target: 'idle', actions: assign({ entries: ({ event }) => event.output.entries, nextBefore: ({ event }) => event.output.nextBefore }) },
            onError: { target: 'idle', actions: 'fail' },
          },
        },
        idle: {
          on: {
            SELECT: { target: 'opening', actions: 'select' },
            MORE: { target: 'loadingMore', guard: ({ context }) => context.nextBefore !== null },
            UNDO_RESTORE: { target: 'undoing', guard: ({ context }) => context.restored !== null },
          },
        },
        loadingMore: {
          invoke: {
            src: 'list',
            input: ({ context }) => ({ boardId: context.boardId, before: context.nextBefore ?? undefined }),
            onDone: {
              target: 'idle',
              actions: assign({ entries: ({ context, event }) => [...context.entries, ...event.output.entries], nextBefore: ({ event }) => event.output.nextBefore }),
            },
            onError: { target: 'idle', actions: 'fail' },
          },
        },
        opening: {
          on: { SELECT: { target: 'opening', reenter: true, actions: 'select' }, BACK_TO_NOW: { target: 'idle', actions: 'backToNow' } },
          invoke: {
            src: 'openVersion',
            input: ({ context }) => ({ boardId: context.boardId, atSeq: context.selected?.seqLast ?? 0 }),
            onDone: { target: 'viewing', actions: assign({ version: ({ event }) => event.output }) },
            onError: { target: 'idle', actions: ['fail', assign(nowShown)] },
          },
        },
        viewing: {
          on: {
            SELECT: { target: 'opening', actions: 'select' },
            BACK_TO_NOW: { target: 'idle', actions: 'backToNow' },
            RESTORE: 'restoring',
          },
        },
        restoring: {
          invoke: {
            src: 'restore',
            input: ({ context }) => ({ boardId: context.boardId, atSeq: context.selected?.seqLast ?? 0 }),
            onDone: { target: 'loading', actions: assign({ ...nowShown, restored: ({ event }) => event.output, error: '' }) },
            onError: { target: 'viewing', actions: 'fail' },
          },
        },
        undoing: {
          // The board right before the restore batch is the board at the seq before its first op.
          invoke: {
            src: 'restore',
            input: ({ context }) => ({ boardId: context.boardId, atSeq: (context.restored?.seqFirst ?? 1) - 1 }),
            onDone: { target: 'loading', actions: assign({ restored: null, error: '' }) },
            onError: { target: 'idle', actions: 'fail' },
          },
        },
      },
    },
  },
})
