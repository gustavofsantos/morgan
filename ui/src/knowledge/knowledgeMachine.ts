// Knowledge: every doc and post-it, filtered by tag, kind, placement, archive state and text. Typing
// waits a moment before it queries; each new query cancels the one in flight, so an older result
// never lands over a newer one. It reloads when the store changes, from any writer (MCP included).
// The core calls are actors (knowledgeCore.ts provides them), so this machine runs without the DOM.
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import { EMPTY_KNOWLEDGE, NO_FILTERS, type KnowledgeData, type KnowledgeFilters } from './knowledgeCore'

/** How long typing pauses before the search runs. */
export const SEARCH_DEBOUNCE_MS = 150

export type KnowledgeContext = {
  data: KnowledgeData
  filters: KnowledgeFilters
  /** Tag ids whose children are hidden in the nav. Every tag starts expanded. */
  collapsed: string[]
  /** The item shown in the preview. */
  selectedId: string | null
  /** A change arrived during a load, so the list is loaded again once it lands. */
  dirty: boolean
  error: string
}

export type KnowledgeEvent =
  | { type: 'CHANGED' }
  | { type: 'TEXT'; text: string }
  | { type: 'FILTER'; filters: Partial<Omit<KnowledgeFilters, 'text'>> }
  /** Everything: clears every filter except the search text. */
  | { type: 'EVERYTHING' }
  | { type: 'SELECT'; contentId: string | null }
  | { type: 'TOGGLE_TAG'; tagId: string }
  | { type: 'RETRY' }

type Loaded = { data: KnowledgeData; filters: KnowledgeFilters }

export const knowledgeMachine = setup({
  types: {
    context: {} as KnowledgeContext,
    events: {} as KnowledgeEvent,
  },
  guards: {
    dirty: ({ context }) => context.dirty,
  },
  delays: {
    debounce: SEARCH_DEBOUNCE_MS,
  },
  actors: {
    load: fromPromise<Loaded, KnowledgeFilters>(async ({ input }) => ({ data: EMPTY_KNOWLEDGE, filters: input })),
    // Fires once when watching starts and then whenever the store's change sequence moves.
    watch: fromCallback<KnowledgeEvent>(() => undefined),
  },
}).createMachine({
  id: 'knowledge',
  context: {
    data: EMPTY_KNOWLEDGE,
    filters: NO_FILTERS,
    collapsed: [],
    selectedId: null,
    dirty: false,
    error: '',
  },
  invoke: { src: 'watch' },
  initial: 'loading',
  on: {
    TEXT: {
      target: '.debouncing',
      reenter: true,
      actions: assign({ filters: ({ context, event }) => ({ ...context.filters, text: event.text }) }),
    },
    FILTER: {
      target: '.loading',
      reenter: true,
      actions: assign({ filters: ({ context, event }) => ({ ...context.filters, ...event.filters }), dirty: false }),
    },
    EVERYTHING: {
      target: '.loading',
      reenter: true,
      actions: assign({ filters: ({ context }) => ({ ...NO_FILTERS, text: context.filters.text }), dirty: false }),
    },
    SELECT: { actions: assign({ selectedId: ({ event }) => event.contentId }) },
    TOGGLE_TAG: {
      actions: assign({
        collapsed: ({ context, event }) =>
          context.collapsed.includes(event.tagId)
            ? context.collapsed.filter((id) => id !== event.tagId)
            : [...context.collapsed, event.tagId],
      }),
    },
  },
  states: {
    loading: {
      on: { CHANGED: { actions: assign({ dirty: true }) } },
      invoke: {
        src: 'load',
        input: ({ context }) => context.filters,
        onDone: [
          {
            guard: 'dirty',
            target: 'loading',
            reenter: true,
            actions: assign(({ event }) => ({ data: event.output.data, filters: event.output.filters, error: '', dirty: false })),
          },
          { target: 'ready', actions: assign(({ event }) => ({ data: event.output.data, filters: event.output.filters, error: '' })) },
        ],
        onError: { target: 'ready', actions: assign({ error: ({ event }) => String(event.error) }) },
      },
    },
    // Typing: the query waits until the text stops changing for a moment.
    debouncing: {
      after: { debounce: 'loading' },
    },
    ready: {
      on: {
        CHANGED: 'loading',
        // Reloads after a load that failed. The error stays until the next load lands.
        RETRY: 'loading',
      },
    },
  },
})
