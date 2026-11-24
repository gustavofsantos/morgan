// The items of a todo list (#167), as the core's `todo.rs` keeps them: `items: Map<id, item>` in a
// `todo` content doc, ordered by a fractional `order` key, never by position, so a move writes only
// `order` and a concurrent edit of the item's text survives. Nothing is deleted: removing sets
// `archived_at`. `order`, `due` and `assignee` are scalar strings (`scalar()`); `text` is Text.
//
// Every edit is an op applied to a draft inside one `replicas.changeContent`; `applyOp` returns the
// op that undoes it, so a person's undo replays inverses and never reverts a peer's edit.
import * as A from '@automerge/automerge/slim'
import { readString, scalar, type ContentDoc } from '../content'
import { isOrderKey, keyBetween } from '../fractional'

export type TodoItem = {
  id: string
  order: string
  text: string
  checked: boolean
  checkedAt: number | undefined
  due: string | undefined
  assignee: string | undefined
}

type RawItem = { order?: unknown; text?: string; checked?: boolean; checked_at?: number; due?: unknown; assignee?: unknown; archived_at?: number }

const asItem = (raw: unknown): RawItem | undefined => (raw && typeof raw === 'object' ? raw : undefined)

function readItem(id: string, raw: unknown): TodoItem | undefined {
  const item = asItem(raw)
  const order = readString(item?.order)
  if (!item || item.archived_at != null || !order || !isOrderKey(order)) return undefined
  return {
    id,
    order,
    text: item.text ?? '',
    checked: item.checked === true,
    checkedAt: item.checked === true ? item.checked_at : undefined,
    due: readString(item.due),
    assignee: readString(item.assignee),
  }
}

/** The active items in list order. */
export function todoItems(doc: ContentDoc | undefined): TodoItem[] {
  const items = Object.entries(doc?.items ?? {}).flatMap(([id, raw]) => readItem(id, raw) ?? [])
  return items.toSorted((a, b) => a.order.localeCompare(b.order, 'en') || a.id.localeCompare(b.id, 'en'))
}

/** How far along the list is: ticked and total. */
export function todoProgress(items: readonly TodoItem[]): { done: number; total: number } {
  return { done: items.filter((item) => item.checked).length, total: items.length }
}

/** The first unticked items, for the minimized card. */
export const firstOpen = (items: readonly TodoItem[], count: number): TodoItem[] => items.filter((item) => !item.checked).slice(0, count)

/** What the list shows: every item, or only the unticked ones. */
export const visibleItems = (items: readonly TodoItem[], hideChecked: boolean): TodoItem[] => (hideChecked ? items.filter((item) => !item.checked) : [...items])

/** A todo list's title (its first line, as the library shows it). */
export const todoTitle = (doc: ContentDoc | undefined): string => (doc?.title ?? '').split('\n', 1)[0]

/** The id of the item above `id` in `items` (null when it is first), the target of "after". */
export function itemBefore(items: readonly TodoItem[], id: string): string | null {
  const index = items.findIndex((item) => item.id === id)
  return index > 0 ? items[index - 1].id : null
}

export type TodoOp =
  | { op: 'add'; id: string; after: string | null; text: string }
  | { op: 'remove'; id: string; at: number }
  | { op: 'restore'; id: string }
  | { op: 'check'; id: string; checked: boolean; at: number; expect?: boolean }
  | { op: 'move'; id: string; after: string | null }
  | { op: 'text'; id: string; text: string }

/** A key for a new or moved item right after `after` (null puts it first), ignoring `skip`. */
function orderAfter(draft: ContentDoc, after: string | null, skip?: string): string {
  const items = todoItems(draft).filter((item) => item.id !== skip)
  const index = after === null ? -1 : items.findIndex((item) => item.id === after)
  if (after !== null && index < 0) throw new Error(`item ${after} is missing or removed`)
  const order = keyBetween(items[index]?.order ?? null, items[index + 1]?.order ?? null)
  if (!order) throw new Error('item order keys cannot be split')
  return order
}

const itemOf = (draft: ContentDoc, id: string): RawItem | undefined => asItem(draft.items?.[id])

/** Where an item is among the active ones, as the id above it, for its inverse move. */
const afterOf = (draft: ContentDoc, id: string): string | null => itemBefore(todoItems(draft), id)

const live = (item: RawItem | undefined): item is RawItem => item !== undefined && item.archived_at == null

function addItem(draft: ContentDoc, op: Extract<TodoOp, { op: 'add' }>): TodoOp {
  draft.items ??= {}
  draft.items[op.id] = { order: scalar(orderAfter(draft, op.after)), checked: false, text: op.text }
  return { op: 'remove', id: op.id, at: Date.now() }
}

function removeItem(draft: ContentDoc, op: Extract<TodoOp, { op: 'remove' }>): TodoOp | null {
  const item = itemOf(draft, op.id)
  if (!live(item)) return null
  item.archived_at = op.at
  return { op: 'restore', id: op.id }
}

function restoreItem(draft: ContentDoc, op: Extract<TodoOp, { op: 'restore' }>): TodoOp | null {
  const item = itemOf(draft, op.id)
  if (!item || item.archived_at == null) return null
  delete item.archived_at
  return { op: 'remove', id: op.id, at: Date.now() }
}

function checkItem(draft: ContentDoc, op: Extract<TodoOp, { op: 'check' }>): TodoOp | null {
  const item = itemOf(draft, op.id)
  if (!live(item)) return null
  const was = item.checked === true
  if (was === op.checked || (op.expect !== undefined && was !== op.expect)) return null
  item.checked = op.checked
  if (op.checked) item.checked_at = op.at
  else delete item.checked_at
  return { op: 'check', id: op.id, checked: was, at: Date.now(), expect: op.checked }
}

function moveItem(draft: ContentDoc, op: Extract<TodoOp, { op: 'move' }>): TodoOp | null {
  const item = itemOf(draft, op.id)
  if (!live(item) || op.after === op.id) return null
  const was = afterOf(draft, op.id)
  item.order = scalar(orderAfter(draft, op.after, op.id))
  return { op: 'move', id: op.id, after: was }
}

function editText(draft: ContentDoc, op: Extract<TodoOp, { op: 'text' }>): null {
  if (live(itemOf(draft, op.id))) A.updateText(draft, ['items', op.id, 'text'], op.text)
  return null
}

/**
 * Applies one op to the draft and returns the op that undoes it, or null when it changed nothing
 * (an item that is gone, a tick someone else already made). An undo never overwrites a peer: a tick
 * is undone only while the item still holds what was set. Text edits have no inverse here.
 */
export function applyOp(draft: ContentDoc, op: TodoOp): TodoOp | null {
  switch (op.op) {
    case 'add':
      return addItem(draft, op)
    case 'remove':
      return removeItem(draft, op)
    case 'restore':
      return restoreItem(draft, op)
    case 'check':
      return checkItem(draft, op)
    case 'move':
      return moveItem(draft, op)
    case 'text':
      return editText(draft, op)
  }
}

/** Where Alt+Shift+↑/↓ sends an item: the id to put it after (null: first), or undefined at an end. */
export function neighbourAfter(items: readonly TodoItem[], id: string, direction: -1 | 1): string | null | undefined {
  const index = items.findIndex((item) => item.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= items.length) return undefined
  if (direction === 1) return items[target].id
  return target === 0 ? null : items[target - 1].id
}
