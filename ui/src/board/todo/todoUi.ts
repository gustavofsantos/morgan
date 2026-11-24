// The interaction state of one todo list view (#167), as a machine: which item has the caret, whether
// ticked items are hidden, which item is being dragged, and the person's undo history. The history
// holds inverse ops (items.ts), applied as new edits, so undoing never reverts a peer's change.
import { assign, setup } from 'xstate'
import type { TodoOp } from './items'

/** Applies an op to the list and returns the op that undoes it (null when it changed nothing). */
export type ApplyOp = (op: TodoOp) => TodoOp | null

/** `active`: the caret is in the list, so its rows stay editable even when it is minimized. */
type Context = { apply: ApplyOp; active: boolean; focusId: string | null; hideChecked: boolean; dragId: string | null; undo: TodoOp[]; redo: TodoOp[] }

export type TodoUiEvent =
  | { type: 'FOCUS'; id: string }
  | { type: 'FOCUSED' }
  | { type: 'LEAVE' }
  | { type: 'TOGGLE_HIDE' }
  | { type: 'DRAG_START'; id: string }
  | { type: 'DRAG_END' }
  | { type: 'DID'; inverse: TodoOp | null }
  | { type: 'UNDO' }
  | { type: 'REDO' }

const LIMIT = 100

/** Runs the top of `from` and puts its inverse on `to`; ops that no longer apply are dropped. */
function step(context: Context, from: 'undo' | 'redo'): Partial<Context> {
  const to = from === 'undo' ? 'redo' : 'undo'
  const stack = [...context[from]]
  let inverse: TodoOp | null = null
  while (stack.length > 0 && inverse === null) {
    const op = stack.pop() as TodoOp
    inverse = context.apply(op)
  }
  return { [from]: stack, [to]: inverse ? [...context[to], inverse].slice(-LIMIT) : context[to] }
}

export const todoUiMachine = setup({
  types: { context: {} as Context, events: {} as TodoUiEvent, input: {} as { apply: ApplyOp; focusId: string | null } },
}).createMachine({
  id: 'todoUi',
  context: ({ input }) => ({ apply: input.apply, active: input.focusId !== null, focusId: input.focusId, hideChecked: false, dragId: null, undo: [], redo: [] }),
  on: {
    FOCUS: { actions: assign(({ event }) => ({ focusId: event.id, active: true })) },
    LEAVE: { actions: assign({ active: false, focusId: null }) },
    FOCUSED: { actions: assign({ focusId: null }) },
    TOGGLE_HIDE: { actions: assign(({ context }) => ({ hideChecked: !context.hideChecked })) },
    DRAG_START: { actions: assign(({ event }) => ({ dragId: event.id })) },
    DRAG_END: { actions: assign({ dragId: null }) },
    // A new edit makes the redo history stale.
    DID: { guard: ({ event }) => event.inverse !== null, actions: assign(({ context, event }) => ({ undo: [...context.undo, event.inverse as TodoOp].slice(-LIMIT), redo: [] })) },
    UNDO: { actions: assign(({ context }) => step(context, 'undo')) },
    REDO: { actions: assign(({ context }) => step(context, 'redo')) },
  },
})
