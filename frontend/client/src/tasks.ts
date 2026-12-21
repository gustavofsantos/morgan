import type { Assignee, Author, Note, Task, TaskInit, TaskPatch } from '@morgan/protocol'

import { MorganError } from './client'
import { between } from './order'
import { isClosed, statusOf, taskboard } from './statuses'
import type { StoredBoard, StoredTask } from './statuses'
import type { Store } from './store'
import { dispatch, filled, planThread } from './task-runs'
import type { Reading } from './task-runs'
import type { Wake } from './mail'

const TITLE_MAX = 300
const DESCRIPTION_MAX = 20_000

/** Who writes a task, and what the daemon would do when one goes to an agent. */
export interface TaskWriting { store: Store; author: Author; wake: Wake }

/** The live tasks of a board, as stored. */
export function liveTasks(store: Store, board: string): StoredTask[] {
  return store.all<StoredTask>('task', board).filter((task) => task.archivedAt == null)
}

function cleanTitle(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '' || [...trimmed].length > TITLE_MAX) throw new MorganError('invalid', `O título de uma tarefa tem de 1 a ${TITLE_MAX} caracteres`)
  return trimmed
}

function cleanDescription(text: string): string {
  if ([...text].length > DESCRIPTION_MAX) throw new MorganError('invalid', `A descrição passa de ${DESCRIPTION_MAX} caracteres`)
  return text.trimEnd()
}

/** An order key for position `index` among the tasks of `status`, leaving `moving` out. */
function slot(tasks: StoredTask[], where: { status: string; moving?: string; index: number }): string {
  const keys = tasks.filter((task) => task.status === where.status && task.id !== where.moving).map((task) => task.order).toSorted()
  const at = Math.min(where.index, keys.length)
  return between(keys[at - 1] ?? null, keys[at] ?? null)
}

function checkAgent(store: Store, assignee: Assignee | null | undefined): void {
  if (assignee?.kind === 'agent') store.live('agent', assignee.id, 'O agente')
}

export function createTask(writing: TaskWriting, args: { board: string; task: TaskInit }, fromNote: string | null = null) {
  const { store, author } = writing
  const init = args.task
  const title = cleanTitle(init.title)
  const description = cleanDescription(init.description ?? '')
  const board = taskboard(store, args.board)
  const status = statusOf(board, init.status)
  checkAgent(store, init.assignee)
  const every = store.all<StoredTask>('task', board.id)
  const id = crypto.randomUUID()
  const at = store.now()
  const task: StoredTask = {
    id, address: `morgan://task/${id}`, boardId: board.id, number: Math.max(0, ...every.map((known) => known.number)) + 1,
    title, description, status: status.id, priority: init.priority ?? 'none', assignee: init.assignee ?? null, threadId: null,
    order: slot(liveTasks(store, board.id), { status: status.id, index: 0 }), author, createdAt: at, statusAt: at,
    closedAt: isClosed(status.category) ? at : null, archivedAt: null, fromNote,
  }
  task.threadId = planThread(store, task, null)
  const tx = store.begin(author)
  tx.create({ kind: 'task', id, board: board.id }, task)
  const change = tx.commit()
  dispatch(writing, task, null)
  return { value: filled({ store }, board, store.get('task', id) as StoredTask), change }
}

export function updateTask(writing: TaskWriting, args: { task: string; patch: TaskPatch }) {
  const { store, author } = writing
  const old = store.live('task', args.task, 'A tarefa') as StoredTask
  const { patch } = args
  if (patch.assignee !== undefined) checkAgent(store, patch.assignee)
  const next: StoredTask = {
    ...old,
    title: patch.title == null ? old.title : cleanTitle(patch.title),
    description: patch.description == null ? old.description : cleanDescription(patch.description),
    priority: patch.priority ?? old.priority,
    assignee: patch.assignee === undefined ? old.assignee : patch.assignee,
  }
  next.threadId = planThread(store, next, old.assignee)
  const tx = store.begin(author)
  const { title, description, priority, assignee, threadId } = next
  tx.update<StoredTask>({ kind: 'task', id: old.id, board: old.boardId }, { title, description, priority, assignee, threadId })
  const change = tx.commit()
  dispatch(writing, next, old.assignee)
  const board = store.get('board', old.boardId) as StoredBoard
  return { value: filled({ store }, board, store.get('task', old.id) as StoredTask), change }
}

export function moveTask(store: Store, author: Author, args: { task: string; status: string; index?: number | null }) {
  const old = store.live('task', args.task, 'A tarefa') as StoredTask
  const board = taskboard(store, old.boardId)
  const status = statusOf(board, args.status)
  const order = slot(liveTasks(store, board.id), { status: status.id, moving: old.id, index: args.index ?? 0 })
  const entered = old.status === status.id ? {} : {
    status: status.id, statusAt: store.now(), closedAt: isClosed(status.category) ? old.closedAt ?? store.now() : null,
  }
  const tx = store.begin(author)
  const value = tx.update<StoredTask>({ kind: 'task', id: old.id, board: board.id }, { order, ...entered })
  return { value: filled({ store }, board, value), change: tx.commit() }
}

/** A note's first line as a title, without heading marks, and the rest as the description. */
export function splitText(text: string): { title: string; description: string } {
  const [first = '', ...rest] = text.trim().split('\n')
  const title = first.replace(/^#+/, '').trim()
  return { title: title === '' ? 'Untitled' : [...title].slice(0, TITLE_MAX).join(''), description: rest.join('\n').trim() }
}

export function taskFromNote(writing: TaskWriting, args: { note: string; board: string }) {
  const note = writing.store.live('note', args.note, 'A nota') as Note & { archivedAt: number | null }
  const from = writing.store.live('board', note.boardId, 'O quadro') as StoredBoard
  if (from.layout !== 'whiteboard') throw new MorganError('invalid', 'Uma tarefa nasce de uma nota de whiteboard')
  return createTask(writing, { board: args.board, task: splitText(note.text) }, note.id)
}

/** A task by id, with its key and its agent's state. */
export function readTask(reading: Reading, id: string): Task | undefined {
  const { store } = reading
  const task = store.get('task', id) as StoredTask | undefined
  if (task == null) return undefined
  return filled(reading, store.get('board', task.boardId) as StoredBoard, task)
}
