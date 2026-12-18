import type { Column, ColumnPatch } from '@morgan/protocol'

import type { CardWrite, TaskboardContext, TaskboardEvent } from './types'

/**
 * The column steps of the taskboard: each one changes the board at once, so the screen does not wait for the
 * daemon, and queues the write that makes it so. A column added or removed shows once the daemon sends it.
 */

type Ctx = TaskboardContext
type Change = Partial<Ctx>
type Of<K extends TaskboardEvent['type']> = Extract<TaskboardEvent, { type: K }>

/** Maybe and Done are on every kanban: they can be renamed, recoloured and moved, never removed. */
export const REQUIRED: ReadonlySet<string> = new Set(['maybe', 'done'])

/** Where a new card goes when no column is named: Maybe, or the first column of an older board without one. */
export const firstColumn = (columns: readonly Column[]) => columns.find((column) => column.id === 'maybe')?.id ?? columns[0]?.id ?? null

const CLOSED: Change = { naming: null, limiting: null, adding: false, removing: null }

const queued = (ctx: Ctx, write: CardWrite): Change => ({ queue: [...ctx.queue, write] })

const withColumns = (ctx: Ctx, columns: Column[]): Change => ({ board: ctx.board == null ? null : { ...ctx.board, columns } })

const columnsOf = (ctx: Ctx) => ctx.board?.columns ?? []

/** The column with the patch laid over it, as the daemon will have it. */
function patched(column: Column, patch: ColumnPatch): Column {
  return {
    ...column,
    name: patch.name ?? column.name,
    color: patch.color === undefined ? column.color : patch.color,
    collapsed: patch.collapsed ?? column.collapsed,
    limit: patch.limit === undefined ? column.limit : patch.limit,
  }
}

function patchColumn(ctx: Ctx, { column, patch }: { column: string; patch: ColumnPatch }): Change {
  if (!columnsOf(ctx).some((known) => known.id === column)) return CLOSED
  const columns = columnsOf(ctx).map((known) => (known.id === column ? patched(known, patch) : known))
  return { ...CLOSED, ...withColumns(ctx, columns), ...queued(ctx, { op: 'updateColumn', column, patch }) }
}

function rename(ctx: Ctx, { name }: Of<'rename'>): Change {
  const column = columnsOf(ctx).find((known) => known.id === ctx.naming)
  const clean = name.trim()
  if (column == null || clean === '' || clean === column.name) return CLOSED
  return patchColumn(ctx, { column: column.id, patch: { name: clean } })
}

function limit(ctx: Ctx, event: Of<'limit'>): Change {
  const column = columnsOf(ctx).find((known) => known.id === ctx.limiting)
  if (column == null || column.limit === event.limit) return CLOSED
  return patchColumn(ctx, { column: column.id, patch: { limit: event.limit } })
}

function shiftColumn(ctx: Ctx, { column, by }: Of<'shiftColumn'>): Change {
  const columns = columnsOf(ctx)
  const from = columns.findIndex((known) => known.id === column)
  const to = Math.min(Math.max(from + by, 0), columns.length - 1)
  if (from < 0 || to === from) return {}
  const moved = columns.filter((known) => known.id !== column)
  moved.splice(to, 0, columns[from])
  return { ...withColumns(ctx, moved), ...queued(ctx, { op: 'moveColumn', column, index: to }) }
}

function addColumn(ctx: Ctx, { name }: Of<'addColumn'>): Change {
  if (name.trim() === '') return CLOSED
  return { ...CLOSED, ...queued(ctx, { op: 'addColumn', name: name.trim() }) }
}

/** The column and its cards leave the screen; the cards show again in the column they went to. */
function removed(ctx: Ctx, column: string, to: string | null): Change {
  const target = to ?? firstColumn(columnsOf(ctx).filter((known) => known.id !== column))
  const moving = Object.values(ctx.notes).filter((note) => (ctx.pending[note.id]?.column ?? note.column) === column)
  const pending = { ...ctx.pending }
  for (const note of moving) pending[note.id] = { ...ctx.pending[note.id], column: target }
  return {
    ...CLOSED,
    pending,
    ...withColumns(ctx, columnsOf(ctx).filter((known) => known.id !== column)),
    ...queued(ctx, { op: 'removeColumn', column, to, moved: moving.map((note) => note.id) }),
  }
}

/** An empty column goes at once, with Undo; one with cards asks where they go first. */
function askRemoveColumn(ctx: Ctx, { column }: Of<'askRemoveColumn'>): Change {
  if (REQUIRED.has(column)) return {}
  const full = Object.values(ctx.notes).some((note) => ctx.pending[note.id] !== null && (ctx.pending[note.id]?.column ?? note.column) === column)
  return full ? { ...CLOSED, removing: column } : removed(ctx, column, null)
}

export const COLUMN_HANDLERS = {
  nameColumn: (_ctx: Ctx, event: Of<'nameColumn'>): Change => ({ ...CLOSED, naming: event.column }),
  rename,
  cancelName: (): Change => CLOSED,
  patchColumn,
  limitColumn: (_ctx: Ctx, event: Of<'limitColumn'>): Change => ({ ...CLOSED, limiting: event.column }),
  limit,
  shiftColumn,
  addingColumn: (): Change => ({ ...CLOSED, adding: true }),
  addColumn,
  askRemoveColumn,
  removeColumn: (ctx: Ctx, event: Of<'removeColumn'>): Change => (ctx.removing == null ? CLOSED : removed(ctx, ctx.removing, event.to)),
  cancelColumn: (): Change => CLOSED,
}
