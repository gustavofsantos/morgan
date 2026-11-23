// The "Note deleted · Undo" toast after a removal on the board, and what its Undo restores: exactly
// that removal, even after other edits. ⌘Z undoes the last board edit through the scene store's
// history, and hides the toast when that edit was the removal. Restoring is the caller's job
// (boardEdits.restore); this machine only remembers what to restore and when to hide.
import { assign, setup } from 'xstate'
import type { Removal } from './boardEdits'

/** How long the toast stays up. */
export const TOAST_MS = 8000

export type RemovalToastContext = {
  /** The last removal, until it is undone. */
  last: Removal | null
  message: string
}

export type RemovalToastEvent =
  | { type: 'REMOVED'; removal: Removal; message: string }
  | { type: 'UNDONE' }
  | { type: 'DISMISS' }

export const removalToastMachine = setup({
  types: {
    context: {} as RemovalToastContext,
    events: {} as RemovalToastEvent,
  },
  delays: { toast: TOAST_MS },
}).createMachine({
  id: 'removalToast',
  context: { last: null, message: '' },
  initial: 'hidden',
  on: {
    REMOVED: {
      target: '.shown',
      reenter: true,
      actions: assign(({ event }) => ({ last: event.removal, message: event.message })),
    },
    UNDONE: { target: '.hidden', actions: assign({ last: null, message: '' }) },
  },
  states: {
    hidden: {},
    shown: {
      after: { toast: 'hidden' },
      on: { DISMISS: 'hidden' },
    },
  },
})

const BOARD_ITEMS: Record<string, [string, string]> = { shape: ['Shape', 'shapes'], text: ['Text', 'text items'] }

/** The message when shapes (#155) or text (#157) are among the removed items; undefined when none is. */
function shapesMessage(kinds: readonly string[]): string | undefined {
  const items = kinds.filter((kind) => kind in BOARD_ITEMS)
  if (items.length === 0) return undefined
  if (items.length < kinds.length || new Set(items).size > 1) return `${kinds.length} items removed from board`
  const [one, many] = BOARD_ITEMS[items[0]]
  return items.length === 1 ? `${one} removed from board` : `${items.length} ${many} removed from board`
}

/** What the toast says about a removal, given the kinds of the removed items. */
export function removalMessage(kinds: readonly string[], connections: number): string {
  return shapesMessage(kinds) ?? componentsMessage(kinds, connections)
}

/** Nodes that point at a session or a terminal row rather than content: "Session removed from board". */
const POINTERS = [
  { kind: 'session', one: 'Session', many: 'sessions' },
  { kind: 'terminal', one: 'Terminal', many: 'terminals' },
]

/** The message when every removed item is one pointer kind. */
function pointersMessage(kinds: readonly string[]): string | undefined {
  for (const { kind, one, many } of POINTERS) {
    const count = kinds.filter((item) => item === kind).length
    if (count > 0 && count === kinds.length) return count === 1 ? `${one} removed from board` : `${count} ${many} removed from board`
  }
  return undefined
}

function componentsMessage(kinds: readonly string[], connections: number): string {
  const only = pointersMessage(kinds)
  if (only) return only
  const pointers = kinds.filter((kind) => POINTERS.some((pointer) => pointer.kind === kind)).length
  const notes = kinds.filter((kind) => kind === 'postit').length
  const docs = kinds.length - notes - pointers
  if (kinds.length === 0) return connections === 1 ? 'Connection removed' : `${connections} connections removed`
  if (docs === 0) return notes === 1 ? 'Note deleted' : `${notes} notes deleted`
  if (notes === 0) return docs === 1 ? 'Document removed from board' : `${docs} documents removed from board`
  return `${notes} ${notes === 1 ? 'note' : 'notes'} deleted, ${docs} ${docs === 1 ? 'document' : 'documents'} removed`
}
