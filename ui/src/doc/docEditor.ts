// Lifecycle of the doc editor in one node. The element arrives through a ref callback (MOUNT) and
// leaves with it (UNMOUNT); the `view` actor owns the ProseMirror view for exactly as long as the
// element exists, so there is no effect to forget a cleanup for. The caller provides `view`.
import { assign, fromCallback, setup, type EventObject } from 'xstate'

type Context = { element: HTMLElement | null }
type Events = { type: 'MOUNT'; element: HTMLElement } | { type: 'UNMOUNT' }

export const docEditorMachine = setup({
  types: { context: {} as Context, events: {} as Events },
  actors: {
    // Placeholder; DocEditor and tests provide the real one. Return a cleanup to destroy the view.
    view: fromCallback<EventObject, { element: HTMLElement }>(() => undefined),
  },
}).createMachine({
  id: 'docEditor',
  context: { element: null },
  initial: 'unmounted',
  states: {
    unmounted: {
      on: { MOUNT: { target: 'mounted', actions: assign({ element: ({ event }) => event.element }) } },
    },
    mounted: {
      invoke: { src: 'view', input: ({ context }) => ({ element: context.element as HTMLElement }) },
      on: {
        // A new element (the node was re-created) gets a fresh view.
        MOUNT: { target: 'mounted', reenter: true, actions: assign({ element: ({ event }) => event.element }) },
        UNMOUNT: { target: 'unmounted', actions: assign({ element: null }) },
      },
    },
  },
})
