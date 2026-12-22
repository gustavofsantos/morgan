import { describe, expect, it } from 'vitest'

import { Morgan, MorganError, createMemoryClient } from './index'

describe('statuses in the in-memory Morgan', () => {
  it('keeps statuses by category, one per category at least', async () => {
    const morgan = new Morgan(createMemoryClient())
    const board = (await morgan.createBoard('Summer sale', 'taskboard')).value
    await morgan.addStatus(board.id, { name: 'In Review', category: 'started' })
    await morgan.addStatus(board.id, { name: 'Ideas', category: 'backlog', index: 0 })
    let ids = (await morgan.addStatus(board.id, { name: 'In Review', category: 'started' })).value.statuses.map((status) => status.id)
    expect(ids).toEqual(['ideas', 'backlog', 'todo', 'in-progress', 'in-review', 'in-review-2', 'done', 'canceled'])
    ids = (await morgan.moveStatus(board.id, 'in-review', 0)).value.statuses.map((status) => status.id)
    expect(ids.slice(3, 5)).toEqual(['in-review', 'in-progress'])
    const renamed = (await morgan.renameStatus(board.id, 'in-progress', 'Doing')).value
    expect(renamed.statuses.find((status) => status.id === 'in-progress')?.name).toBe('Doing')
    await expect(morgan.addStatus(board.id, { name: 'Dropped', category: 'canceled' })).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.addStatus(board.id, { name: ' ', category: 'started' })).rejects.toThrow('name')
    await expect(morgan.renameStatus(board.id, 'nope', 'x')).rejects.toBeInstanceOf(MorganError)
  })

  it('moves the tasks of a removed status and refuses the last of a category', async () => {
    const morgan = new Morgan(createMemoryClient())
    const board = (await morgan.createBoard('Summer sale', 'taskboard')).value
    await morgan.addStatus(board.id, { name: 'In Review', category: 'started' })
    await morgan.createTask(board.id, { title: 'One', status: 'in-review' })
    await morgan.createTask(board.id, { title: 'Two', status: 'in-review' })
    await expect(morgan.removeStatus(board.id, 'todo')).rejects.toThrow('only status')
    await expect(morgan.removeStatus(board.id, 'in-review', 'in-review')).rejects.toBeInstanceOf(MorganError)
    const removed = await morgan.removeStatus(board.id, 'in-review', 'done')
    const content = await morgan.openBoard(board.id)
    expect(content.tasks.map((task) => [task.title, task.status, task.closedAt != null])).toEqual([['Two', 'done', true], ['One', 'done', true]])
    await morgan.undo(removed.change.id)
    expect((await morgan.openBoard(board.id)).board.statuses).toHaveLength(6)
  })

  it('changes the prefix of the keys', async () => {
    const morgan = new Morgan(createMemoryClient())
    const board = (await morgan.createBoard('Summer sale', 'taskboard')).value
    const task = (await morgan.createTask(board.id, { title: 'One' })).value
    await morgan.setPrefix(board.id, ' ssl ')
    expect((await morgan.openBoard(board.id)).tasks[0].key).toBe('SSL-1')
    await expect(morgan.setPrefix(board.id, 'TOOLONG')).rejects.toBeInstanceOf(MorganError)
    expect(task.key).toBe('SUM-1')
  })
})
