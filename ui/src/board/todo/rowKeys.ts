// What a key does in a todo item's text field (#167), as a pure rule: Enter adds an item below,
// Backspace on an empty one removes it, Alt+Shift+↑/↓ moves it, ↑/↓ walk the list, and the undo keys
// replay the person's own list edits.
import { itemBefore, neighbourAfter, type TodoItem } from './items'

export type RowKeys = { key: string; alt: boolean; shift: boolean; meta: boolean; ctrl: boolean }

export type RowCommand =
  | { type: 'add'; after: string }
  | { type: 'remove'; id: string; focus: string | null }
  | { type: 'move'; id: string; after: string | null }
  | { type: 'focus'; id: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'leave' }

/** The item to put the caret in after removing `id`: the one above, else the one below. */
function focusAfterRemoval(items: readonly TodoItem[], id: string): string | null {
  return itemBefore(items, id) ?? items.find((item) => item.id !== id)?.id ?? null
}

function moveCommand(keys: RowKeys, item: TodoItem, items: readonly TodoItem[]): RowCommand | null {
  const direction = keys.key === 'ArrowUp' ? -1 : 1
  const after = neighbourAfter(items, item.id, direction)
  return after === undefined ? null : { type: 'move', id: item.id, after }
}

function walkCommand(key: string, item: TodoItem, items: readonly TodoItem[]): RowCommand | null {
  const index = items.findIndex((other) => other.id === item.id)
  const next = items[index + (key === 'ArrowUp' ? -1 : 1)]
  return next ? { type: 'focus', id: next.id } : null
}

function plainCommand(keys: RowKeys, item: TodoItem, items: readonly TodoItem[]): RowCommand | null {
  const { key } = keys
  if (key === 'Enter' && !keys.alt && !keys.shift) return { type: 'add', after: item.id }
  if (key === 'Backspace' && item.text === '') return { type: 'remove', id: item.id, focus: focusAfterRemoval(items, item.id) }
  return key === 'Escape' ? { type: 'leave' } : null
}

/** `items` are the ones on screen, in order; `item` is the one whose field has the caret. */
export function rowCommand(keys: RowKeys, item: TodoItem, items: readonly TodoItem[]): RowCommand | null {
  const { key } = keys
  if (keys.meta || keys.ctrl) return key.toLowerCase() === 'z' ? { type: keys.shift ? 'redo' : 'undo' } : null
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return plainCommand(keys, item, items)
  if (keys.alt && keys.shift) return moveCommand(keys, item, items)
  return keys.alt || keys.shift ? null : walkCommand(key, item, items)
}
