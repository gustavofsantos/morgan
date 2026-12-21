import type { Assignee, Task } from '@morgan/protocol'

import { COMMENT_HANDLERS } from './comment-handlers'
import { dropIndex, groups, orderAt, shown, step } from './logic'
import { SETTING_HANDLERS, queued } from './settings'
import type { TaskboardContext, TaskboardEvent, TaskWrite } from './types'

type Ctx = TaskboardContext
type Change = Partial<Ctx>
type Of<K extends TaskboardEvent['type']> = Extract<TaskboardEvent, { type: K }>

function content(ctx: Ctx, event: Of<'content'>): Change {
  const tasks = Object.fromEntries(event.content.tasks.map((task) => [task.id, task]))
  const found = ctx.focus != null && tasks[ctx.focus] != null
  const still = (id: string | null) => (id != null && tasks[id] != null ? id : null)
  return {
    board: event.content.board,
    tasks,
    open: found ? ctx.focus : still(ctx.open),
    cursor: found ? ctx.focus : still(ctx.cursor),
    focus: found ? null : ctx.focus,
  }
}

const current = (ctx: Ctx, id: string) => {
  const task = ctx.tasks[id]
  const edit = ctx.pending[id]
  return task == null || edit === null ? undefined : { ...task, ...edit }
}

/** Shows the edit at once and queues the write that makes it. */
function edited(ctx: Ctx, edit: Partial<Task>, write: Extract<TaskWrite, { id: string }>): Change {
  return { pending: { ...ctx.pending, [write.id]: { ...ctx.pending[write.id], ...edit } }, ...queued(ctx, write) }
}

/** The first backlog status, where a new task starts unless it is written in a column. */
const firstStatus = (ctx: Ctx) => ctx.board?.statuses.find((status) => status.category === 'backlog')?.id ?? ctx.board?.statuses[0]?.id ?? null

/** `more`: the composer stays open for the next task. */
function save(ctx: Ctx, event: Of<'save'>): Change {
  if (ctx.composing == null) return {}
  const title = event.title.trim()
  if (title === '') return { composing: null }
  const write: TaskWrite = { op: 'create', status: ctx.composing, title, description: event.description.trim(), priority: 'none' }
  return { composing: event.more === true ? ctx.composing : null, chained: event.more === true, ...queued(ctx, write) }
}

function moveTo(ctx: Ctx, where: { id: string; status: string; index: number }): Change {
  if (current(ctx, where.id) == null) return { dragging: null }
  const order = orderAt(shown(ctx.tasks, ctx.pending), { status: where.status, moving: where.id, index: where.index })
  return { dragging: null, ...edited(ctx, { status: where.status, order }, { op: 'move', ...where }) }
}

/** Letting go: the task goes where the line shows; outside a column, or where it was, nothing changes. */
function drop(ctx: Ctx): Change {
  const stop = { dragging: null, over: null }
  const task = ctx.dragging == null ? undefined : current(ctx, ctx.dragging)
  if (task == null || ctx.over == null) return stop
  const index = dropIndex(shown(ctx.tasks, ctx.pending), ctx.over, task)
  if (index == null) return stop
  return { ...moveTo(ctx, { id: task.id, status: ctx.over.column, index }), over: null }
}

/** Sends the held assignment, if any. */
function sendAssign(ctx: Ctx): Change {
  const held = ctx.assigning
  if (held == null) return {}
  return { assigning: null, ...queued(ctx, { op: 'update', id: held.id, patch: { assignee: held.assignee } }) }
}

/** An agent gets the task only after the seconds Undo lasts; you, or nobody, at once. */
function setAssignee(ctx: Ctx, event: Of<'setAssignee'>): Change {
  const before = { ...ctx, ...sendAssign(ctx) }
  const assignee: Assignee | null = event.assignee
  const shownNow = { pending: { ...before.pending, [event.id]: { ...before.pending[event.id], assignee } }, picking: null }
  if (assignee?.kind !== 'agent') return { ...before, ...shownNow, ...queued(before, { op: 'update', id: event.id, patch: { assignee } }) }
  const name = ctx.agents.find((agent) => agent.id === assignee.id)?.name ?? 'the agent'
  return { ...before, ...shownNow, assigning: { id: event.id, assignee, name } }
}

function undoAssign(ctx: Ctx): Change {
  const held = ctx.assigning
  if (held == null) return {}
  const rest = { ...ctx.pending[held.id] }
  delete rest.assignee
  return { assigning: null, pending: { ...ctx.pending, [held.id]: rest } }
}

/** The columns the keys move in: the board's statuses, or the list as one. */
function columns(ctx: Ctx): string[][] {
  if (ctx.board == null) return []
  const arrange = { grouping: ctx.view === 'board' ? 'status' as const : ctx.grouping, ordering: ctx.ordering, agents: ctx.agents, filter: ctx.filter }
  const all = groups(ctx.board, shown(ctx.tasks, ctx.pending), arrange).map((group) => group.tasks.map((task) => task.id))
  return ctx.view === 'board' ? all : [all.flat()]
}

function remove(ctx: Ctx, event: Of<'remove'>): Change {
  const id = event.id ?? ctx.open ?? ctx.cursor
  if (id == null || current(ctx, id) == null) return {}
  return { open: ctx.open === id ? null : ctx.open, pending: { ...ctx.pending, [id]: null }, ...queued(ctx, { op: 'archive', id }) }
}

function reply(ctx: Ctx, event: Of<'reply'>): Change {
  const thread = ctx.thread?.thread
  const body = event.body.trim()
  if (thread == null || body === '') return {}
  return queued(ctx, { op: 'reply', agent: thread.agentId, thread: thread.id, body })
}

type Handlers = { [K in TaskboardEvent['type']]: (ctx: Ctx, event: Of<K>) => Change }

const HANDLERS: Handlers = {
  content,
  agents: (_ctx, event) => ({ agents: event.agents }),
  thread: (_ctx, event) => ({ thread: event.thread }),
  compose: (ctx, event) => ({ composing: event.status ?? firstStatus(ctx), chained: false, picking: null }),
  save,
  cancelCompose: () => ({ composing: null }),
  openTask: (ctx, event) => {
    const id = event.id ?? ctx.cursor
    return id == null ? {} : { open: id, cursor: id, thread: null, composing: null, picking: null }
  },
  closeTask: () => ({ open: null, thread: null, picking: null }),
  cursor: (_ctx, event) => ({ cursor: event.id }),
  step: (ctx, event) => ({ cursor: step(columns(ctx), ctx.cursor, event.to) }),
  pick: (ctx, event) => {
    const id = event.id ?? ctx.open ?? ctx.cursor
    return id == null ? {} : { picking: { picker: event.picker, id } }
  },
  closePicker: () => ({ picking: null }),
  setStatus: (ctx, event) => ({ ...moveTo(ctx, { id: event.id, status: event.status, index: 0 }), picking: null }),
  setPriority: (ctx, event) => ({ ...edited(ctx, { priority: event.priority }, { op: 'update', id: event.id, patch: { priority: event.priority } }), picking: null }),
  setAssignee,
  sendAssign,
  undoAssign,
  edit: (ctx, event) => edited(ctx, event.patch, { op: 'update', id: event.id, patch: event.patch }),
  remove,
  reply,
  ...SETTING_HANDLERS,
  ...COMMENT_HANDLERS,
  drag: (_ctx, event) => ({ dragging: event.id, over: null, offset: { x: 0, y: 0 } }),
  dragOver: (ctx, event) => (ctx.dragging == null ? {} : { over: event.over, offset: event.offset }),
  drop,
  dragEnd: () => ({ dragging: null, over: null }),
}

/** Every event but the writes' results is a pure step from one context to the next. */
export const reduce = (ctx: Ctx, event: TaskboardEvent): Change =>
  (HANDLERS[event.type] as (ctx: Ctx, event: TaskboardEvent) => Change)(ctx, event)

/** The tasks a write touches: its own, or those a removed status sent elsewhere. */
const touched = (write: TaskWrite | undefined): string[] => {
  if (write == null) return []
  if ('id' in write) return [write.id]
  return write.op === 'removeStatus' ? write.moved : []
}

/** The first write landed: its tasks' pending edits go once no later write touches them. */
export function settled(ctx: Ctx): Change {
  const [write, ...queue] = ctx.queue
  const later = new Set(queue.flatMap(touched))
  const done = touched(write).filter((id) => !later.has(id) && ctx.assigning?.id !== id)
  if (done.length === 0) return { queue }
  const pending = { ...ctx.pending }
  for (const id of done) delete pending[id]
  return { queue, pending }
}
