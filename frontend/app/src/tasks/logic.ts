import { between } from '@morgan/client'
import type { Agent, Assignee, Board, Priority, Status, Task } from '@morgan/protocol'

import type { Grouping, Ordering, Over, Pending, Step } from './types'

/** In the order the pickers list them, Linear's: no priority first, then from the most urgent. */
export const PRIORITIES: Priority[] = ['none', 'urgent', 'high', 'medium', 'low']

export const PRIORITY_NAMES: Record<Priority, string> = { none: 'No priority', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' }

const RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }

/** The tasks as Morgan has them with the edits it has yet to confirm; archived ones go. */
export function shown(tasks: Record<string, Task>, pending: Pending): Task[] {
  return Object.values(tasks).flatMap((task) => {
    const edit = pending[task.id]
    if (edit === null) return []
    return [edit == null ? task : { ...task, ...edit }]
  })
}

const byOrder = (a: Task, b: Task) => (a.order < b.order ? -1 : Number(a.order > b.order))
const touched = (task: Task) => Math.max(task.createdAt, task.statusAt)

const SORTS: Record<Ordering, (a: Task, b: Task) => number> = {
  manual: byOrder,
  priority: (a, b) => RANK[a.priority] - RANK[b.priority] || byOrder(a, b),
  updated: (a, b) => touched(b) - touched(a) || byOrder(a, b),
}

export const sorted = (tasks: Task[], ordering: Ordering) => tasks.toSorted(SORTS[ordering])

/** Whether the task's key or title has every word of the filter. */
export function matches(task: Task, filter: string | null): boolean {
  const words = (filter ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const text = `${task.key} ${task.title}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

export interface Group { id: string; name: string; status?: Status; tasks: Task[] }

export const agentOf = (agents: Agent[], assignee: Assignee | null) =>
  (assignee?.kind === 'agent' ? agents.find((agent) => agent.id === assignee.id) : undefined)

export function assigneeName(agents: Agent[], assignee: Assignee | null): string {
  if (assignee == null) return 'No assignee'
  if (assignee.kind === 'person') return 'You'
  return agentOf(agents, assignee)?.name ?? 'An agent'
}

const assigneeId = (assignee: Assignee | null) => (assignee?.kind === 'agent' ? assignee.id : assignee?.kind ?? 'none')

/** The statuses as columns; Canceled only while it holds tasks. */
function byStatus(board: Board, tasks: Task[]): Group[] {
  return board.statuses
    .map((status) => ({ id: status.id, name: status.name, status, tasks: tasks.filter((task) => task.status === status.id) }))
    .filter((group) => group.status.category !== 'canceled' || group.tasks.length > 0)
}

function byAssignee(agents: Agent[], tasks: Task[]): Group[] {
  const ids = ['person', ...agents.map((agent) => agent.id), 'none']
  return ids.map((id) => {
    const of = tasks.filter((task) => assigneeId(task.assignee) === id)
    return { id, name: assigneeName(agents, of[0]?.assignee ?? null), tasks: of }
  }).filter((group) => group.tasks.length > 0)
}

function byPriority(tasks: Task[]): Group[] {
  return [...PRIORITIES.slice(1), 'none' as const]
    .map((priority) => ({ id: priority, name: PRIORITY_NAMES[priority], tasks: tasks.filter((task) => task.priority === priority) }))
    .filter((group) => group.tasks.length > 0)
}

export interface Arrange { grouping: Grouping; ordering: Ordering; agents: Agent[]; filter: string | null }

/** The tasks in their groups, each group in the chosen order. */
export function groups(board: Board, all: Task[], arrange: Arrange): Group[] {
  const tasks = all.filter((task) => matches(task, arrange.filter))
  const grouped = {
    status: () => byStatus(board, tasks),
    assignee: () => byAssignee(arrange.agents, tasks),
    priority: () => byPriority(tasks),
  }[arrange.grouping]()
  return grouped.map((group) => ({ ...group, tasks: sorted(group.tasks, arrange.ordering) }))
}

/** The order key that puts a task at `index` among a status's other tasks. */
export function orderAt(tasks: Task[], where: { status: string; moving: string; index: number }): string {
  const others = sorted(tasks.filter((task) => task.status === where.status && task.id !== where.moving), 'manual')
  const at = Math.max(0, Math.min(where.index, others.length))
  return between(others[at - 1]?.order ?? null, others[at]?.order ?? null)
}

/** Where a drop lands among the status's other tasks; null where it would not move. */
export function dropIndex(tasks: Task[], over: Over, moving: Task): number | null {
  const others = sorted(tasks.filter((task) => task.status === over.column && task.id !== moving.id), 'manual')
  const at = over.card == null ? others.length : others.findIndex((task) => task.id === over.card) + (over.after ? 1 : 0)
  const index = Math.max(0, at)
  const same = moving.status === over.column
  const before = sorted(tasks.filter((task) => task.status === over.column), 'manual').findIndex((task) => task.id === moving.id)
  return same && before === index ? null : index
}

const clamp = (value: number, size: number) => Math.max(0, Math.min(value, size - 1))

/** J/K move in a column (in the list, down the whole list); H/L move to the next column with tasks, at the same height. */
export function step(columns: string[][], cursor: string | null, to: Step): string | null {
  const filled = columns.filter((column) => column.length > 0)
  if (filled.length === 0) return null
  const col = Math.max(0, filled.findIndex((column) => cursor != null && column.includes(cursor)))
  const row = Math.max(0, cursor == null ? -1 : filled[col].indexOf(cursor))
  if (cursor == null || !filled[col].includes(cursor)) return filled[0][0]
  if (to === 'up' || to === 'down') return filled[col][clamp(row + (to === 'down' ? 1 : -1), filled[col].length)]
  const next = filled[clamp(col + (to === 'right' ? 1 : -1), filled.length)]
  return next[clamp(row, next.length)]
}

/** The line that shows where a dragged task would land: before or after a task of the column. */
export function markIn(tasks: Task[], over: Over | null, dragging: string | null): { card: string; after: boolean } | null {
  if (over == null || dragging == null) return null
  if (over.card != null) return { card: over.card, after: over.after }
  const last = tasks.filter((task) => task.id !== dragging).at(-1)
  return last == null ? null : { card: last.id, after: true }
}
