import type { TaskboardContext, TaskboardEvent } from './types'

/** Typing somewhere, where a letter is a letter and not a key. */
const typing = (target: EventTarget | null) => target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]') != null

const MOVES = new Map<string, TaskboardEvent>([
  ['j', { type: 'step', to: 'down' }], ['ArrowDown', { type: 'step', to: 'down' }],
  ['k', { type: 'step', to: 'up' }], ['ArrowUp', { type: 'step', to: 'up' }],
  ['h', { type: 'step', to: 'left' }], ['ArrowLeft', { type: 'step', to: 'left' }],
  ['l', { type: 'step', to: 'right' }], ['ArrowRight', { type: 'step', to: 'right' }],
])

/** The task the keys act on: the open one, else the one under the cursor. */
const target = (ctx: TaskboardContext) => ctx.open ?? ctx.cursor

type Rule = (ctx: TaskboardContext, id: string | null) => TaskboardEvent | null

const onTask = (event: TaskboardEvent): Rule => (_ctx, id) => (id == null ? null : event)

function escape(ctx: TaskboardContext): TaskboardEvent | null {
  if (ctx.display) return { type: 'display', open: false }
  if (ctx.open != null) return { type: 'closeTask' }
  return ctx.filter == null ? null : { type: 'filter', text: null }
}

const openIt: Rule = (ctx) => (ctx.open == null && ctx.cursor != null ? { type: 'openTask' } : null)

/** Linear's keys: S, P and A open the menus, I takes the task, Enter or O opens it, C writes one, F filters. */
const RULES = new Map<string, Rule>([
  ['Escape', escape],
  ['s', onTask({ type: 'pick', picker: 'status' })],
  ['p', onTask({ type: 'pick', picker: 'priority' })],
  ['a', onTask({ type: 'pick', picker: 'assignee' })],
  ['i', (_ctx, id) => (id == null ? null : { type: 'setAssignee', id, assignee: { kind: 'person' } })],
  ['Enter', openIt],
  ['o', openIt],
  ['c', () => ({ type: 'compose' })],
  ['f', (ctx) => ({ type: 'filter', text: ctx.filter ?? '' })],
])

/** What a key means on the taskboard; null for a key that means nothing here. J, K, H and L move only with no task open. */
export function keyEvent(key: string, ctx: TaskboardContext): TaskboardEvent | null {
  const move = ctx.open == null ? MOVES.get(key) : undefined
  return move ?? RULES.get(key)?.(ctx, target(ctx)) ?? null
}

/** ⌘B switches Board and List; ⌘⌫ deletes the task. */
function chord(event: KeyboardEvent, ctx: TaskboardContext): TaskboardEvent | null {
  if (!event.metaKey && !event.ctrlKey) return keyEvent(event.key, ctx)
  if (event.key === 'b') return { type: 'toggleView' }
  return event.key === 'Backspace' && target(ctx) != null ? { type: 'remove' } : null
}

/** Something on top of the board takes the keys itself. */
const covered = (ctx: TaskboardContext) => ctx.picking != null || ctx.settings || ctx.composing != null

/** Esc closes a menu or the statuses even when the focus is elsewhere (on the notice's Undo, say). */
function uncover(ctx: TaskboardContext, event: KeyboardEvent): TaskboardEvent | null {
  if (event.key !== 'Escape' || typing(event.target)) return null
  if (ctx.picking != null) return { type: 'closePicker' }
  return ctx.settings ? { type: 'settings', open: false } : null
}

/** The board's keys, heard on the window while it shows. Returns the cleanup, for a ref callback. */
export function listen(read: () => TaskboardContext, send: (event: TaskboardEvent) => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    const ctx = read()
    if (event.altKey || (typing(event.target) && !covered(ctx))) return
    const found = covered(ctx) ? uncover(ctx, event) : chord(event, ctx)
    if (found == null) return
    event.preventDefault()
    send(found)
  }
  globalThis.addEventListener('keydown', onKey)
  return () => globalThis.removeEventListener('keydown', onKey)
}
