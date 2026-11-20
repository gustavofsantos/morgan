import { assign, setup } from 'xstate'
import type { NodeKind } from './model'

type Selection = { ids: readonly string[]; editingId: string | null }
type Event =
  | { type: 'NODE_CREATED'; id: string; kind: NodeKind }
  | { type: 'EDIT_POSTIT'; id: string }
  | { type: 'FINISH_EDIT' }

export const selectionMachine = setup({
  types: { context: {} as Selection, events: {} as Event },
}).createMachine({
  context: { ids: [], editingId: null },
  on: {
    NODE_CREATED: { actions: assign(({ event }) => ({
      ids: [event.id],
      editingId: event.kind === 'postit' ? event.id : null,
    })) },
    EDIT_POSTIT: { actions: assign(({ event }) => ({ ids: [event.id], editingId: event.id })) },
    FINISH_EDIT: { actions: assign({ editingId: null }) },
  },
})
