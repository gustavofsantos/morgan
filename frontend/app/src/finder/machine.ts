import type { Morgan } from '@morgan/client'
import type { Board, RecentNote } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, enqueueActions, fromPromise, setup } from 'xstate'

import type { Action, Found, Here } from './rows'
import { find, rowsOf } from './rows'

/** A pause in typing before the search runs. */
export const SEARCH_MS = 80

export interface FinderContext {
  morgan: Morgan
  boards: Board[]
  here: Here
  recents: RecentNote[]
  query: string
  /** What is on screen; kept while a new search runs, so the list does not blink. */
  shown: Found
  cursor: number
}

export type FinderEvent =
  | { type: 'type'; text: string }
  | { type: 'move'; by: number }
  | { type: 'choose'; index?: number }
  | { type: 'close' }

/** What the palette asks of the app. */
export type FinderOut = { type: 'found'; action: Action } | { type: 'closeFind' }

const search = fromPromise(({ input }: { input: { morgan: Morgan; query: string; board: string | null } }) =>
  input.morgan.search(input.query, input.board))

const recall = fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.recents())

const wrap = (index: number, count: number) => (count === 0 ? 0 : (index + count) % count)

/** ⌘K: what you type, what it finds and where the cursor is. */
export const finderMachine = setup({
  types: {
    context: {} as FinderContext,
    events: {} as FinderEvent,
    input: {} as { morgan: Morgan; boards: Board[]; here: Here },
  },
  actors: { search, recall },
  actions: {
    show: assign((_, found: Found | null) => (found == null ? {} : { shown: found, cursor: 0 })),
    /** Recents arrive after the palette opens; they show while nothing is typed. */
    keepRecents: assign(({ context }, recents: RecentNote[]) => {
      const shown = context.query.trim() === '' ? find('', null, { ...context, recents }) : null
      return shown == null ? { recents } : { recents, shown }
    }),
    choose: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'choose') return
      const row = rowsOf(context.shown)[event.index ?? context.cursor]
      if (row != null) enqueue.sendParent({ type: 'found', action: row.action } satisfies FinderOut)
    }),
  },
}).createMachine({
  id: 'finder',
  context: ({ input }) => ({
    ...input, recents: [], query: '', shown: find('', null, { ...input, recents: [] }) ?? { groups: [], nothing: null }, cursor: 0,
  }),
  invoke: {
    src: 'recall',
    input: ({ context }) => ({ morgan: context.morgan }),
    onDone: { actions: { type: 'keepRecents', params: ({ event }) => event.output } },
    // An older daemon has no recents: the palette then offers the boards alone.
    onError: {},
  },
  on: {
    type: { target: '.waiting', actions: assign({ query: ({ event }) => event.text }) },
    move: { actions: assign({ cursor: ({ context, event }) => wrap(context.cursor + event.by, rowsOf(context.shown).length) }) },
    choose: { actions: 'choose' },
    close: { actions: enqueueActions(({ enqueue }) => enqueue.sendParent({ type: 'closeFind' } satisfies FinderOut)) },
  },
  initial: 'idle',
  states: {
    idle: {},
    waiting: {
      always: {
        guard: ({ context }) => find(context.query, null, context) != null,
        target: 'idle',
        actions: { type: 'show', params: ({ context }) => find(context.query, null, context) },
      },
      after: { [SEARCH_MS]: 'searching' },
    },
    searching: {
      invoke: {
        src: 'search',
        input: ({ context }) => ({ morgan: context.morgan, query: context.query, board: context.here.board?.id ?? null }),
        onDone: {
          target: 'idle',
          actions: { type: 'show', params: ({ context, event }) => find(context.query, event.output, context) },
        },
        onError: { target: 'idle', actions: { type: 'show', params: { groups: [], nothing: 'Não consegui buscar.' } } },
      },
    },
  },
})

export type FinderActor = ActorRefFrom<typeof finderMachine>
