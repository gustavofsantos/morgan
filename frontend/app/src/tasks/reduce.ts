import type { Note, NotePatch } from '@morgan/protocol'

import { dropIndex, orderAt, shown } from './cards'
import { COLUMN_HANDLERS, firstColumn } from './columns'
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
  const write: CardWrite = { op: 'create', column: ctx.composing, text, priority: ctx.draftPriority }
  return { composing: more === true ? ctx.composing : null, chained: more === true, ...queued(ctx, write) }
}

function closeCard(ctx: Ctx, text: string): Change {
  const card = ctx.open == null ? undefined : ctx.notes[ctx.open]
  if (card == null) return { open: null }
  const now = ctx.pending[card.id]?.text ?? card.text
  if (text === now) return { open: null }
  return { open: null, ...edit(ctx, card.id, { text }) }
}

function edit(ctx: Ctx, id: string, patch: NotePatch): Change {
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

/** Something is open or being written, so a key is not a command. */
const busy = (ctx: Ctx) => ctx.open != null || ctx.composing != null || ctx.removing != null || ctx.naming != null || ctx.limiting != null || ctx.adding

type Handlers = { [K in TaskboardEvent['type']]: (ctx: Ctx, event: Extract<TaskboardEvent, { type: K }>) => Change }

const HANDLERS: Handlers = {
  content,
  compose: (ctx, event) => ({ composing: event.column ?? firstColumn(ctx.board?.columns ?? []), open: null, chained: false }),
  newCardKey: (ctx) => (busy(ctx) ? {} : HANDLERS.compose(ctx, { type: 'compose' })),
  save,
  composePriority: (_ctx, event) => ({ draftPriority: event.priority }),
  cancelCompose: () => ({ composing: null }),
  openCard: (_ctx, event) => ({ open: event.id, composing: null }),
  closeCard: (ctx, event) => closeCard(ctx, event.text),
  priority: (ctx, event) => {
    const id = event.id ?? ctx.open
    return id == null ? {} : edit(ctx, id, { priority: event.priority })
  },
  moveTo,
  remove,
  ...COLUMN_HANDLERS,
  toggleImportant: (ctx) => ({ importantOnly: !ctx.importantOnly }),
  drag: (_ctx, event) => ({ dragging: event.id, over: null, offset: { x: 0, y: 0 } }),
  dragOver: (ctx, event) => (ctx.dragging == null ? {} : { over: event.over, offset: event.offset }),
  drop,
  dragEnd: () => ({ dragging: null, over: null }),
}

/** Every event but the writes' results is a pure step from one context to the next. */
export const reduce = (ctx: Ctx, event: TaskboardEvent): Change =>
  (HANDLERS[event.type] as (ctx: Ctx, event: TaskboardEvent) => Change)(ctx, event)

/** The cards a write touches: its own, or those a deleted column sent elsewhere. */
const touched = (write: CardWrite | undefined): string[] => {
  if (write == null) return []
  if ('id' in write) return [write.id]
  return write.op === 'removeColumn' ? write.moved : []
}

/** The first write landed: its cards' pending edits go once no later write touches them. */
export function settled(ctx: Ctx): Change {
  const [write, ...queue] = ctx.queue
  const later = new Set(queue.flatMap(touched))
  const done = touched(write).filter((id) => !later.has(id))
  if (done.length === 0) return { queue }
  const pending = { ...ctx.pending }
  for (const id of done) delete pending[id]
  return { queue, pending }
}
