// What a todo list view does to its content (#167): one op per edit, applied to the replica in one
// change, with its inverse handed to the view's machine for undo. Text edits are not in the history:
// the field's own undo and the CRDT merge handle those.
import type { ContentDoc } from '../content'
import type { BoardReplicas } from '../replicas'
import { applyOp, type TodoOp } from './items'
import { takeItemFocus } from './pendingFocus'

/** Applies `op` to the list `contentId` and returns the op that undoes it. */
export function runOp(replicas: BoardReplicas, contentId: string, op: TodoOp): TodoOp | null {
  let inverse: TodoOp | null = null
  replicas.changeContent(contentId, (draft: ContentDoc) => {
    inverse = applyOp(draft, op)
  })
  return inverse
}

/** What the list's machine starts with: how it edits, and the item waiting for the caret, if any. */
export const machineInput = (replicas: BoardReplicas, contentId: string) => ({
  apply: (op: TodoOp) => runOp(replicas, contentId, op),
  focusId: takeItemFocus(contentId),
})
