// The tag autocomplete as an XState machine. It holds the typed query, the highlighted row and
// the create-in-flight state. Choosing a row reports the tag through the `onChoose` the caller
// sent with CONFIRM. Creating a new path goes through the injected `createPath` actor, so the
// machine runs without the DOM or the core.
import { assign, fromPromise, setup } from 'xstate'
import type { TagRef } from './core'
import type { TagOption } from './tagOptions'

export type ChooseTag = (tag: TagRef) => void

type Context = {
  query: string
  highlighted: number
  /** The path being created, while the machine is in `creating`. */
  creating: string | null
  /** Where the created tag goes. Wrapped so the function is not read as an assigner. */
  pending: { onChoose: ChooseTag } | null
  createPath: (path: string) => Promise<TagRef>
  error: string | null
}

export type TagInputEvent =
  | { type: 'INPUT'; value: string }
  /** Move the highlight by one row, wrapping. `count` is the number of rows on screen. */
  | { type: 'MOVE'; step: 1 | -1; count: number }
  | { type: 'HIGHLIGHT'; index: number }
  /** Choose a row (Enter sends the highlighted one; a click sends the clicked one). */
  | { type: 'CONFIRM'; option: TagOption | undefined; onChoose: ChooseTag }
  | { type: 'CANCEL' }

export type TagInputInput = {
  /** Creates every missing tag of `path` and returns the leaf. Only runs on an explicit create row. */
  createPath: (path: string) => Promise<TagRef>
}

const wrap = (index: number, count: number) => (count === 0 ? 0 : (index + count) % count)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const tagInputMachine = setup({
  types: {
    context: {} as Context,
    events: {} as TagInputEvent,
    input: {} as TagInputInput,
  },
  actors: {
    createPath: fromPromise<TagRef, { path: string; createPath: (path: string) => Promise<TagRef> }>(
      ({ input }) => input.createPath(input.path),
    ),
  },
  actions: {
    setQuery: assign({
      query: ({ event }) => (event.type === 'INPUT' ? event.value : ''),
      highlighted: 0,
      error: null,
    }),
    moveHighlight: assign({
      highlighted: ({ context, event }) =>
        event.type === 'MOVE' ? wrap(context.highlighted + event.step, event.count) : context.highlighted,
    }),
    highlight: assign({
      highlighted: ({ event }) => (event.type === 'HIGHLIGHT' ? event.index : 0),
    }),
    chooseExisting: ({ event }) => {
      if (event.type === 'CONFIRM' && event.option?.kind === 'tag') {
        event.onChoose(event.option.tag)
      }
    },
    startCreate: assign({
      creating: ({ event }) =>
        event.type === 'CONFIRM' && event.option?.kind === 'create' ? event.option.path : null,
      pending: ({ event }) => (event.type === 'CONFIRM' ? { onChoose: event.onChoose } : null),
      error: null,
    }),
    clearAfterChoice: assign({
      query: '',
      highlighted: 0,
      creating: null,
      pending: null,
      error: null,
    }),
    // The created tag is the create actor's output.
    reportChoice: ({ context, event }) => {
      context.pending?.onChoose((event as unknown as { output: TagRef }).output)
    },
    reportError: assign({
      creating: null,
      // A failed create keeps the query, so the user can correct it.
      error: ({ event }) => errorText((event as unknown as { error: unknown }).error),
    }),
  },
  guards: {
    isTagOption: ({ event }) => event.type === 'CONFIRM' && event.option?.kind === 'tag',
    isCreateOption: ({ event }) => event.type === 'CONFIRM' && event.option?.kind === 'create',
  },
}).createMachine({
  id: 'tagInput',
  context: ({ input }) => ({
    query: '',
    highlighted: 0,
    creating: null,
    pending: null,
    createPath: input.createPath,
    error: null,
  }),
  initial: 'editing',
  states: {
    editing: {
      on: {
        INPUT: { actions: 'setQuery' },
        MOVE: { actions: 'moveHighlight' },
        HIGHLIGHT: { actions: 'highlight' },
        CONFIRM: [
          { guard: 'isTagOption', actions: ['chooseExisting', 'clearAfterChoice'] },
          { guard: 'isCreateOption', target: 'creating', actions: 'startCreate' },
        ],
        CANCEL: { actions: 'clearAfterChoice' },
      },
    },
    creating: {
      invoke: {
        src: 'createPath',
        input: ({ context }) => ({ path: context.creating ?? '', createPath: context.createPath }),
        onDone: { target: 'editing', actions: ['reportChoice', 'clearAfterChoice'] },
        onError: { target: 'editing', actions: 'reportError' },
      },
    },
  },
})
