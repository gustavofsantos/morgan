import type { Board } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { Morgan, MorganError, createMemoryClient } from './index'

const ids = (board: Board) => board.columns.map((column) => column.id)

async function kanban() {
  const morgan = new Morgan(createMemoryClient())
  const tasks = (await morgan.createBoard('Tarefas', 'taskboard')).value
  const opened = async () => (await morgan.openBoard(tasks.id)).board
  return { morgan, tasks, opened }
}

describe('kanban columns in the in-memory Morgan', () => {
  it('starts with Maybe, Doing and Done', async () => {
    const { tasks } = await kanban()
    expect(tasks.columns.map((column) => column.name)).toEqual(['Maybe', 'Doing', 'Done'])
    expect(tasks.columns[0]).toMatchObject({ color: null, collapsed: false, limit: null })
  })

  it('adds columns where asked, with an id from the name', async () => {
    const { morgan, tasks, opened } = await kanban()
    await morgan.addColumn(tasks.id, ' Code review ')
    await morgan.addColumn(tasks.id, 'Backlog', 1)
    await morgan.addColumn(tasks.id, 'Code Review!', 0)
    await morgan.addColumn(tasks.id, '✨', 99)
    expect(ids(await opened())).toEqual(['code-review-2', 'maybe', 'backlog', 'doing', 'done', 'code-review', 'column'])
    await expect(morgan.addColumn(tasks.id, '  ')).rejects.toBeInstanceOf(MorganError)
    for (let n = 0; n < 13; n += 1) await morgan.addColumn(tasks.id, `C${n}`)
    await expect(morgan.addColumn(tasks.id, 'One too many')).rejects.toBeInstanceOf(MorganError)
    const ideas = (await morgan.createBoard('Ideias', 'whiteboard')).value
    await expect(morgan.addColumn(ideas.id, 'Doing')).rejects.toBeInstanceOf(MorganError)
  })

  it('changes a column’s name, color, folding and limit', async () => {
    const { morgan, tasks } = await kanban()
    const changed = await morgan.updateColumn(tasks.id, 'maybe', { name: ' Talvez ', color: 'blue', collapsed: true, limit: 3 })
    expect(changed.value.columns[0]).toEqual({ id: 'maybe', name: 'Talvez', color: 'blue', collapsed: true, limit: 3 })
    const plain = await morgan.updateColumn(tasks.id, 'maybe', { color: null, limit: null })
    expect(plain.value.columns[0]).toEqual({ id: 'maybe', name: 'Talvez', color: null, collapsed: true, limit: null })
    await morgan.undo(plain.change.id)
    expect((await morgan.openBoard(tasks.id)).board.columns[0].limit).toBe(3)
    await expect(morgan.updateColumn(tasks.id, 'maybe', { limit: 0 })).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.updateColumn(tasks.id, 'nope', {})).rejects.toBeInstanceOf(MorganError)
  })

  it('moves columns, Maybe and Done too', async () => {
    const { morgan, tasks, opened } = await kanban()
    await morgan.moveColumn(tasks.id, 'maybe', 2)
    expect(ids(await opened())).toEqual(['doing', 'done', 'maybe'])
    await morgan.moveColumn(tasks.id, 'done', 0)
    expect(ids(await opened())).toEqual(['done', 'doing', 'maybe'])
  })

  it('removes a column and sends its cards to the bottom of another, in one change', async () => {
    const { morgan, tasks, opened } = await kanban()
    for (const [text, column] of [['A', 'doing'], ['B', 'doing'], ['C', 'maybe']]) await morgan.createNote(tasks.id, { text, column, x: 0, y: 0 })
    const texts = async (column: string) => (await morgan.openBoard(tasks.id)).notes
      .filter((note) => note.column === column)
      .toSorted((a, b) => ((a.order ?? '') < (b.order ?? '') ? -1 : 1))
      .map((note) => note.text)
    const removed = await morgan.removeColumn(tasks.id, 'doing')
    expect(ids(removed.value)).toEqual(['maybe', 'done'])
    expect(await texts('maybe')).toEqual(['C', 'B', 'A'])
    await morgan.undo(removed.change.id)
    expect(ids(await opened())).toEqual(['maybe', 'doing', 'done'])
    expect(await texts('doing')).toEqual(['B', 'A'])
    await morgan.removeColumn(tasks.id, 'doing', 'done')
    expect(await texts('done')).toEqual(['B', 'A'])
    await morgan.addColumn(tasks.id, 'Review')
    for (const [column, to] of [['maybe', null], ['review', 'review'], ['review', 'nope'], ['nope', null]]) {
      await expect(morgan.removeColumn(tasks.id, column as string, to)).rejects.toBeInstanceOf(MorganError)
    }
  })
})
