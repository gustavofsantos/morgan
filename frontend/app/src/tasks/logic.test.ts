import type { Agent, Board, Task } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { lifeLine } from './life'
import { dropIndex, groups, markIn, matches, orderAt, shown, step } from './logic'
import { keyEvent } from './keys'
import { reduce, settled } from './reduce'
import type { TaskboardContext } from './types'

const board: Board = {
  id: 'b', address: 'morgan://board/b', title: 'Loja', layout: 'taskboard', prefix: 'LOJ', createdAt: 0, openedAt: null, archivedAt: null,
  statuses: [
    { id: 'backlog', name: 'Backlog', category: 'backlog' }, { id: 'todo', name: 'Todo', category: 'unstarted' },
    { id: 'doing', name: 'Doing', category: 'started' }, { id: 'review', name: 'Review', category: 'started' },
    { id: 'done', name: 'Done', category: 'completed' }, { id: 'canceled', name: 'Canceled', category: 'canceled' },
  ],
}

const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id, address: `morgan://task/${id}`, boardId: 'b', number: 1, key: `LOJ-${id}`, title: id, description: '', status: 'todo', priority: 'none',
  assignee: null, threadId: null, order: 'i', author: { kind: 'person' }, createdAt: 0, statusAt: 0, closedAt: null, archivedAt: null, fromNote: null,
  run: null, comments: [], ...fields,
})

const agents = [{ id: 'g', name: 'Gemini' }] as Agent[]
const arrange = { grouping: 'status' as const, ordering: 'manual' as const, agents, filter: null }
const ids = (list: { tasks: Task[] }[]) => list.map((group) => group.tasks.map((one) => one.id))

describe('the taskboard\'s rules', () => {
  it('groups by status, assignee or priority, in the order chosen', () => {
    const tasks = [
      task('a', { order: 'b', priority: 'low', assignee: { kind: 'agent', id: 'g' } }),
      task('b', { order: 'a', priority: 'urgent', createdAt: 5 }),
      task('c', { status: 'doing', assignee: { kind: 'person' } }),
    ]
    expect(groups(board, tasks, arrange).map((group) => group.name)).toEqual(['Backlog', 'Todo', 'Doing', 'Review', 'Done'])
    expect(ids(groups(board, tasks, arrange))[1]).toEqual(['b', 'a'])
    expect(ids(groups(board, tasks, { ...arrange, ordering: 'priority' }))[1]).toEqual(['b', 'a'])
    expect(ids(groups(board, tasks, { ...arrange, ordering: 'updated' }))[1]).toEqual(['b', 'a'])
    expect(groups(board, tasks, { ...arrange, grouping: 'assignee' }).map((group) => group.name)).toEqual(['You', 'Gemini', 'No assignee'])
    expect(groups(board, tasks, { ...arrange, grouping: 'priority' }).map((group) => group.name)).toEqual(['Urgent', 'Low', 'No priority'])
    expect(groups(board, [task('x', { status: 'canceled' })], arrange).at(-1)?.name).toBe('Canceled')
    expect(matches(task('a', { title: 'Página de produto' }), 'loj-a pág')).toBe(true)
  })

  it('places a task among the others and shows where a drop lands', () => {
    const tasks = [task('a', { order: 'a' }), task('b', { order: 'b' }), task('c', { order: 'c' })]
    expect(orderAt(tasks, { status: 'todo', moving: 'c', index: 0 }) < 'a').toBe(true)
    expect(dropIndex(tasks, { column: 'todo', card: 'b', after: true }, tasks[0])).toBe(1)
    expect(dropIndex(tasks, { column: 'todo', card: 'b', after: false }, tasks[0])).toBeNull()
    expect(dropIndex(tasks, { column: 'doing', card: null, after: false }, tasks[0])).toBe(0)
    expect(markIn(tasks, { column: 'todo', card: null, after: false }, 'a')).toEqual({ card: 'c', after: true })
    expect(markIn(tasks, null, 'a')).toBeNull()
    expect(shown({ a: tasks[0], b: tasks[1] }, { a: null, b: { title: 'B' } }).map((one) => one.title)).toEqual(['B'])
  })

  it('steps through columns and rows', () => {
    const columns = [['a', 'b'], [], ['c']]
    expect(step(columns, null, 'down')).toBe('a')
    expect(step(columns, 'a', 'down')).toBe('b')
    expect(step(columns, 'b', 'down')).toBe('b')
    expect(step(columns, 'b', 'right')).toBe('c')
    expect(step(columns, 'c', 'left')).toBe('a')
    expect(step([[]], 'a', 'up')).toBeNull()
  })

  it('reads a task\'s life on its page', () => {
    const day = 86_400_000
    expect(lifeLine(task('a', { createdAt: 0, statusAt: day }), board, 3 * day)).toBe('Lifetime 3 days · 2 days in Todo')
    expect(lifeLine(task('a', { status: 'done', closedAt: day }), board, 9 * day)).toMatch(/^Lifetime 1 day · Done /)
  })
})

const context = (fields: Partial<TaskboardContext> = {}): TaskboardContext => ({
  morgan: {} as never, boardId: 'b', board, tasks: { a: task('a'), b: task('b', { order: 'j' }) }, agents, pending: {}, view: 'board',
  grouping: 'status', ordering: 'manual', cursor: null, open: null, thread: null, composing: null, chained: false, picking: null,
  assigning: null, display: false, settings: false, filter: null, dragging: null, over: null, offset: { x: 0, y: 0 }, queue: [], focus: null, ...fields,
})

describe('the taskboard\'s steps', () => {
  it('holds a task given to an agent, sends it, or lets Undo keep it', () => {
    const held = { ...context(), ...reduce(context(), { type: 'setAssignee', id: 'a', assignee: { kind: 'agent', id: 'g' } }) }
    expect(held.assigning).toEqual({ id: 'a', assignee: { kind: 'agent', id: 'g' }, name: 'Gemini' })
    expect(held.queue).toEqual([])
    expect(reduce(held, { type: 'undoAssign' }).pending).toEqual({ a: {} })
    const next = { ...held, ...reduce(held, { type: 'setAssignee', id: 'b', assignee: { kind: 'person' } }) }
    expect(next.queue.map((write) => write.op)).toEqual(['update', 'update'])
    expect(next.assigning).toBeNull()
    expect(reduce(context(), { type: 'sendAssign' })).toEqual({})
  })

  it('edits statuses in place and keeps a task shown until its last write lands', () => {
    const moved = reduce(context(), { type: 'moveStatus', status: 'review', by: -1 })
    expect(moved.board?.statuses.map((status) => status.id).slice(2, 4)).toEqual(['review', 'doing'])
    expect(reduce(context(), { type: 'moveStatus', status: 'todo', by: 1 })).toEqual({})
    expect(reduce(context(), { type: 'renameStatus', status: 'todo', name: ' ' })).toEqual({})
    expect(reduce(context(), { type: 'removeStatus', status: 'todo', to: null }).queue?.[0]).toMatchObject({ op: 'removeStatus', moved: ['a', 'b'] })
    expect(reduce(context(), { type: 'prefix', prefix: 'loj' })).toEqual({})
    const two = context({ pending: { a: { title: 'x' } }, queue: [{ op: 'update', id: 'a', patch: {} }, { op: 'update', id: 'a', patch: {} }] })
    expect(settled(two).pending).toBeUndefined()
    expect(settled({ ...two, queue: two.queue.slice(1) }).pending).toEqual({})
  })

  it('reads the keys like Linear', () => {
    expect(keyEvent('j', context())).toEqual({ type: 'step', to: 'down' })
    expect(keyEvent('j', context({ open: 'a' }))).toBeNull()
    expect(keyEvent('s', context())).toBeNull()
    expect(keyEvent('s', context({ cursor: 'a' }))).toEqual({ type: 'pick', picker: 'status' })
    expect(keyEvent('Escape', context({ filter: 'x' }))).toEqual({ type: 'filter', text: null })
    expect(keyEvent('constructor', context())).toBeNull()
  })
})
