import type { TaskboardContext, TaskboardEvent, TaskWrite } from './types'

type Ctx = TaskboardContext
type Change = Partial<Ctx>
type Of<K extends TaskboardEvent['type']> = Extract<TaskboardEvent, { type: K }>

export const queued = (ctx: Ctx, write: TaskWrite): Change => ({ queue: [...ctx.queue, write] })

/** Moving a status keeps it among its category's: one place up or down inside it. */
function moveStatus(ctx: Ctx, event: Of<'moveStatus'>): Change {
  const statuses = ctx.board?.statuses ?? []
  const status = statuses.find((known) => known.id === event.status)
  if (status == null) return {}
  const same = statuses.filter((known) => known.category === status.category)
  const index = same.indexOf(status) + event.by
  if (index < 0 || index >= same.length) return {}
  const board = ctx.board == null ? null : { ...ctx.board, statuses: reordered(statuses, status.id, same[index].id) }
  return { board, ...queued(ctx, { op: 'moveStatus', status: status.id, index }) }
}

/** The statuses with two of them swapped. */
function reordered<T extends { id: string }>(items: T[], a: string, b: string): T[] {
  const ia = items.findIndex((item) => item.id === a)
  const ib = items.findIndex((item) => item.id === b)
  const next = [...items]
  ;[next[ia], next[ib]] = [next[ib], next[ia]]
  return next
}

function removeStatus(ctx: Ctx, event: Of<'removeStatus'>): Change {
  const moved = Object.values(ctx.tasks).filter((task) => task.status === event.status).map((task) => task.id)
  const board = ctx.board == null ? null : { ...ctx.board, statuses: ctx.board.statuses.filter((status) => status.id !== event.status) }
  return { board, ...queued(ctx, { op: 'removeStatus', status: event.status, to: event.to, moved }) }
}

function renameStatus(ctx: Ctx, event: Of<'renameStatus'>): Change {
  const name = event.name.trim()
  const old = ctx.board?.statuses.find((status) => status.id === event.status)
  if (name === '' || old == null || old.name === name) return {}
  const board = ctx.board == null ? null : { ...ctx.board, statuses: ctx.board.statuses.map((status) => (status.id === old.id ? { ...status, name } : status)) }
  return { board, ...queued(ctx, { op: 'renameStatus', status: old.id, name }) }
}

function prefix(ctx: Ctx, event: Of<'prefix'>): Change {
  const next = event.prefix.trim().toUpperCase()
  if (next === '' || next === ctx.board?.prefix) return {}
  return queued(ctx, { op: 'prefix', prefix: next })
}

type Handlers = { [K in 'toggleView' | 'display' | 'group' | 'order' | 'filter' | 'settings' | 'addStatus' | 'renameStatus' | 'moveStatus' | 'removeStatus' | 'prefix']: (ctx: Ctx, event: Of<K>) => Change }

/** The view, its Display options and the status settings. */
export const SETTING_HANDLERS: Handlers = {
  toggleView: (ctx) => ({ view: ctx.view === 'board' ? 'list' : 'board', display: false }),
  display: (_ctx, event) => ({ display: event.open }),
  group: (_ctx, event) => ({ grouping: event.grouping }),
  order: (_ctx, event) => ({ ordering: event.ordering }),
  filter: (_ctx, event) => ({ filter: event.text }),
  settings: (_ctx, event) => ({ settings: event.open, display: false }),
  addStatus: (ctx, event) => (event.name.trim() === '' ? {} : queued(ctx, { op: 'addStatus', name: event.name.trim(), category: event.category })),
  renameStatus,
  moveStatus,
  removeStatus,
  prefix,
}
