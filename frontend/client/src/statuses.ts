import type { Author, Board, Status, StatusCategory, Task } from '@morgan/protocol'

import { MorganError } from './client'
import { between } from './order'
import type { Store, Stored } from './store'

export type StoredBoard = Board & Stored
export type StoredTask = Omit<Task, 'key' | 'run' | 'comments'> & Stored

const NAME_MAX = 40
const STATUSES_MAX = 20
const PREFIX_MAX = 5
export const CATEGORIES: StatusCategory[] = ['backlog', 'unstarted', 'started', 'completed', 'canceled']

/** The statuses a new taskboard starts with, one per category and two started (as the core). */
export function defaultStatuses(): Status[] {
  return [
    { id: 'backlog', name: 'Backlog', category: 'backlog' },
    { id: 'todo', name: 'Todo', category: 'unstarted' },
    { id: 'in-progress', name: 'In Progress', category: 'started' },
    { id: 'done', name: 'Done', category: 'completed' },
    { id: 'canceled', name: 'Canceled', category: 'canceled' },
  ]
}

/** The first three letters or digits of a title, in capitals. */
export function prefixFrom(title: string): string {
  const prefix = title.replaceAll(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()
  return prefix === '' ? 'T' : prefix
}

/** A new board's statuses and prefix: a taskboard's defaults, nothing on a whiteboard. */
export function boardFields(layout: Board['layout'], title: string): Pick<Board, 'statuses' | 'prefix'> {
  return layout === 'taskboard' ? { statuses: defaultStatuses(), prefix: prefixFrom(title) } : { statuses: [], prefix: '' }
}

export const prefixOf = (board: Board) => (board.prefix === '' ? prefixFrom(board.title) : board.prefix)

export const isClosed = (category: StatusCategory) => category === 'completed' || category === 'canceled'

/** The status, checked; the first backlog status when absent. */
export function statusOf(board: Board, id: string | null | undefined): Status {
  const found = id == null
    ? board.statuses.find((status) => status.category === 'backlog') ?? board.statuses[0]
    : board.statuses.find((status) => status.id === id)
  if (found == null) throw new MorganError('invalid', `O quadro não tem o status ${id ?? ''}`)
  return found
}

export function taskboard(store: Store, id: string): StoredBoard {
  const board = store.live('board', id, 'O quadro') as StoredBoard
  if (board.layout !== 'taskboard') throw new MorganError('invalid', 'Só um taskboard tem status e tarefas')
  return board
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '' || [...trimmed].length > NAME_MAX) throw new MorganError('invalid', `O nome de um status tem de 1 a ${NAME_MAX} caracteres`)
  return trimmed
}

function freshId(board: Board, name: string): string {
  const base = name.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== '').join('-') || 'status'
  const taken = (id: string) => board.statuses.some((status) => status.id === id)
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`
    if (!taken(id)) return id
  }
}

/** Where a status of `category` goes: at `index` among that category's statuses (the end when null). */
function slotInCategory(statuses: Status[], category: StatusCategory, index: number | null): number {
  const rank = CATEGORIES.indexOf(category)
  const start = statuses.filter((status) => CATEGORIES.indexOf(status.category) < rank).length
  const count = statuses.filter((status) => status.category === category).length
  return start + Math.min(index ?? count, count)
}

function writeStatuses({ store, author }: { store: Store; author: Author }, board: StoredBoard, statuses: Status[]) {
  const tx = store.begin(author)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { statuses })
  return { value: value as Board, change: tx.commit() }
}

export function addStatus(store: Store, author: Author, args: { board: string; name: string; category: StatusCategory; index?: number | null }) {
  const name = cleanName(args.name)
  if (args.category === 'canceled') throw new MorganError('invalid', 'Um taskboard tem um só status cancelado')
  const board = taskboard(store, args.board)
  if (board.statuses.length >= STATUSES_MAX) throw new MorganError('invalid', `Um taskboard tem no máximo ${STATUSES_MAX} status`)
  const statuses = [...board.statuses]
  statuses.splice(slotInCategory(statuses, args.category, args.index ?? null), 0, { id: freshId(board, name), name, category: args.category })
  return writeStatuses({ store, author }, board, statuses)
}

function position(board: Board, id: string): number {
  const at = board.statuses.findIndex((status) => status.id === id)
  if (at < 0) throw new MorganError('invalid', `O quadro não tem o status ${id}`)
  return at
}

export function renameStatus(store: Store, author: Author, args: { board: string; status: string; name: string }) {
  const name = cleanName(args.name)
  const board = taskboard(store, args.board)
  const at = position(board, args.status)
  const statuses = [...board.statuses]
  statuses[at] = { ...statuses[at], name }
  return writeStatuses({ store, author }, board, statuses)
}

export function moveStatus(store: Store, author: Author, args: { board: string; status: string; index: number }) {
  const board = taskboard(store, args.board)
  const statuses = [...board.statuses]
  const [moved] = statuses.splice(position(board, args.status), 1)
  statuses.splice(slotInCategory(statuses, moved.category, args.index), 0, moved)
  return writeStatuses({ store, author }, board, statuses)
}

/** The tasks of `from`, in their order, at the bottom of `to`. */
function rehome(store: Store, tx: ReturnType<Store['begin']>, move: { board: string; from: string; to: Status }): void {
  const tasks = store.all<StoredTask>('task', move.board).filter((task) => task.archivedAt == null)
  let last = tasks.filter((task) => task.status === move.to.id).map((task) => task.order).toSorted().at(-1) ?? null
  for (const task of tasks.filter((known) => known.status === move.from).toSorted((a, b) => (a.order < b.order ? -1 : 1))) {
    const order = between(last, null)
    last = order
    const closedAt = isClosed(move.to.category) ? task.closedAt ?? store.now() : null
    tx.update({ kind: 'task', id: task.id, board: move.board }, { status: move.to.id, order, statusAt: store.now(), closedAt })
  }
}

export function removeStatus(store: Store, author: Author, args: { board: string; status: string; to?: string | null }) {
  const board = taskboard(store, args.board)
  const removed = board.statuses[position(board, args.status)]
  if (board.statuses.filter((status) => status.category === removed.category).length < 2) {
    throw new MorganError('invalid', `${removed.name} é o único status da sua categoria: dá para renomear, não remover`)
  }
  const target = statusOf(board, args.to)
  if (target.id === removed.id) throw new MorganError('invalid', 'As tarefas vão para outro status, não para o que sai')
  const tx = store.begin(author)
  rehome(store, tx, { board: board.id, from: removed.id, to: target })
  const statuses = board.statuses.filter((status) => status.id !== removed.id)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { statuses })
  return { value: value as Board, change: tx.commit() }
}

export function setPrefix(store: Store, author: Author, args: { board: string; prefix: string }) {
  const prefix = args.prefix.trim().toUpperCase()
  if (!/^[A-Z0-9]+$/.test(prefix) || prefix.length > PREFIX_MAX) throw new MorganError('invalid', `O prefixo tem de 1 a ${PREFIX_MAX} letras ou dígitos`)
  const board = taskboard(store, args.board)
  const tx = store.begin(author)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { prefix })
  return { value: value as Board, change: tx.commit() }
}
