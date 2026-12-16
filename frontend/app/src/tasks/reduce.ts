import type { Note } from '@morgan/protocol'

import { dropIndex, orderAt, shown } from './cards'
import type { CardWrite, TaskboardContext, TaskboardEvent } from './types'

type Ctx = TaskboardContext
type Change = Partial<Ctx>

const queued = (ctx: Ctx, write: CardWrite): Change => ({ queue: [...ctx.queue, write] })

function content(ctx: Ctx, event: Extract<TaskboardEvent, { type: 'content' }>): Change {
  const notes = Object.fromEntries(event.content.notes.map((note) => [note.id, note]))
  const found = ctx.focus != null && notes[ctx.focus] != null
  return {
    board: event.content.board,
    notes,
    open: found ? ctx.focus : openStill(ctx.open, notes),
    focus: found ? null : ctx.focus,
  }
}

/** A card removed elsewhere closes. */
const openStill = (open: string | null, notes: Record<string, Note>) => (open != null && notes[open] != null ? open : null)

/** `more`: the composer stays open for the next card. */
function save(ctx: Ctx, { text, more }: Extract<TaskboardEvent, { type: 'save' }>): Change {
  if (ctx.composing == null) return {}
  if (text.trim() === '') return { composing: null }
  const write: CardWrite = { op: 'create', column: ctx.composing, text, color: ctx.draftColor }
  return { composing: more === true ? ctx.composing : null, chained: more === true, ...queued(ctx, write) }
}

function closeCard(ctx: Ctx, text: string): Change {
  const card = ctx.open == null ? undefined : ctx.notes[ctx.open]
  if (card == null) return { open: null }
  const now = ctx.pending[card.id]?.text ?? card.text
  if (text === now) return { open: null }
  return { open: null, ...edit(ctx, card.id, { text }) }
}

function edit(ctx: Ctx, id: string, patch: { text?: string; color?: Note['color'] }): Change {
  return {
    pending: { ...ctx.pending, [id]: { ...ctx.pending[id], ...patch } },
    ...queued(ctx, { op: 'update', id, patch }),
  }
}

function moveTo(ctx: Ctx, where: { id: string; column: string; index: number }): Change {
  const card = ctx.notes[where.id]
  if (card == null) return { dragging: null }
  const order = orderAt(shown(ctx.notes, ctx.pending), { column: where.column, moving: where.id, index: where.index })
  return {
    dragging: null,
    pending: { ...ctx.pending, [where.id]: { ...ctx.pending[where.id], column: where.column, order } },
    ...queued(ctx, { op: 'move', ...where }),
  }
}

/** Letting go: the card goes where the line shows; outside a column, or where it was, nothing changes. */
function drop(ctx: Ctx): Change {
  const stop = { dragging: null, over: null }
  const card = ctx.dragging == null ? undefined : ctx.notes[ctx.dragging]
  if (card == null || ctx.over == null) return stop
  const cards = shown(ctx.notes, ctx.pending)
  const index = dropIndex(cards, ctx.over, cards.find((known) => known.id === card.id) ?? card)
  if (index == null) return stop
  return { ...moveTo(ctx, { id: card.id, column: ctx.over.column, index }), over: null }
}

function remove(ctx: Ctx): Change {
  if (ctx.open == null) return {}
  return { open: null, pending: { ...ctx.pending, [ctx.open]: null }, ...queued(ctx, { op: 'archive', id: ctx.open }) }
}

function rename(ctx: Ctx, name: string): Change {
  const column = ctx.board?.columns.find((known) => known.id === ctx.naming)
  if (column == null || name.trim() === '' || name.trim() === column.name) return { naming: null }
  const columns = (ctx.board?.columns ?? []).map((known) => (known.id === column.id ? { ...known, name: name.trim() } : known))
  return {
    naming: null,
    board: ctx.board == null ? null : { ...ctx.board, columns },
    ...queued(ctx, { op: 'rename', column: column.id, name: name.trim() }),
  }
}

type Handlers = { [K in TaskboardEvent['type']]: (ctx: Ctx, event: Extract<TaskboardEvent, { type: K }>) => Change }

const HANDLERS: Handlers = {
  content,
  compose: (ctx, event) => ({ composing: event.column ?? ctx.board?.columns[0]?.id ?? null, open: null, chained: false }),
  save,
  composeColor: (_ctx, event) => ({ draftColor: event.color }),
  cancelCompose: () => ({ composing: null }),
  openCard: (_ctx, event) => ({ open: event.id, composing: null }),
  closeCard: (ctx, event) => closeCard(ctx, event.text),
  color: (ctx, event) => (ctx.open == null ? {} : edit(ctx, ctx.open, { color: event.color })),
  moveTo,
  remove,
  nameColumn: (_ctx, event) => ({ naming: event.column }),
  rename: (ctx, event) => rename(ctx, event.name),
  cancelName: () => ({ naming: null }),
  toggleLater: (ctx) => ({ unfolded: !ctx.unfolded }),
  drag: (_ctx, event) => ({ dragging: event.id, over: null, offset: { x: 0, y: 0 } }),
  dragOver: (ctx, event) => (ctx.dragging == null ? {} : { over: event.over, offset: event.offset }),
  drop,
  dragEnd: () => ({ dragging: null, over: null }),
}

/** Every event but the writes' results is a pure step from one context to the next. */
export const reduce = (ctx: Ctx, event: TaskboardEvent): Change =>
  (HANDLERS[event.type] as (ctx: Ctx, event: TaskboardEvent) => Change)(ctx, event)

/** The first write landed: its card's pending edits go once no later write touches it. */
export function settled(ctx: Ctx): Change {
  const [write, ...queue] = ctx.queue
  const id = write != null && 'id' in write ? write.id : null
  if (id == null || queue.some((next) => 'id' in next && next.id === id)) return { queue }
  const { [id]: _done, ...pending } = ctx.pending
  return { queue, pending }
}
