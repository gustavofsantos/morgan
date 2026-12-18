import type { Note } from '@morgan/protocol'
import { describe, expect, it, vi } from 'vitest'

import { between } from './cards'
import { Morgan, MorganError, createMemoryClient } from './index'

const texts = (notes: Note[], column: string) =>
  notes.filter((note) => note.column === column)
    .toSorted((a, b) => ((a.order ?? '') < (b.order ?? '') ? -1 : 1))
    .map((note) => note.text)

async function boards() {
  const client = createMemoryClient()
  const morgan = new Morgan(client)
  const ideas = (await morgan.createBoard('Ideias', 'whiteboard')).value
  const tasks = (await morgan.createBoard('Tarefas', 'taskboard')).value
  return { client, morgan, ideas, tasks }
}

describe('taskboards in the in-memory Morgan', () => {
  it('keys sort between their bounds, like the core', () => {
    expect(between(null, null)).toBe('i')
    expect(between(null, '01')).toBe('00i')
    expect(between('a', 'b')).toBe('ai')
    expect(between('zz', null) > 'zz').toBe(true)
    let top = between(null, null)
    for (let i = 0; i < 100; i += 1) {
      const next = between(null, top)
      expect(next < top && !next.endsWith('0')).toBe(true)
      top = next
    }
  })

  it('puts new cards on top and moves them between columns', async () => {
    const { morgan, ideas, tasks } = await boards()
    const a = (await morgan.createNote(tasks.id, { text: 'A', x: 0, y: 0 })).value
    await morgan.createNote(tasks.id, { text: 'B', x: 0, y: 0 })
    await morgan.createNote(tasks.id, { text: 'C', x: 0, y: 0, column: 'doing' })
    let { notes } = await morgan.openBoard(tasks.id)
    expect(texts(notes, 'maybe')).toEqual(['B', 'A'])
    await morgan.moveNote(a.id, 'maybe', 0)
    await morgan.moveNote(a.id, 'doing', 9)
    ;({ notes } = await morgan.openBoard(tasks.id))
    expect(texts(notes, 'doing')).toEqual(['C', 'A'])
    await expect(morgan.moveNote(a.id, 'nope')).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.createNote(ideas.id, { text: '', x: 0, y: 0, column: 'maybe' })).rejects.toBeInstanceOf(MorganError)
    const loose = (await morgan.createNote(ideas.id, { text: '', x: 0, y: 0 })).value
    await expect(morgan.moveNote(loose.id, 'maybe')).rejects.toBeInstanceOf(MorganError)
  })

  it('sends a note with its lines out in one change, and one Undo brings it back', async () => {
    const { client, morgan, ideas, tasks } = await boards()
    const note = (await morgan.createNote(ideas.id, { text: 'Frete grátis', x: 40, y: 0 })).value
    const other = (await morgan.createNote(ideas.id, { text: '', x: 0, y: 0 })).value
    await morgan.createLine(ideas.id, note.id, other.id)
    const heard = vi.fn()
    client.subscribe(heard)
    const sent = await morgan.sendNote(note.id, tasks.id)
    expect(sent.value).toMatchObject({ boardId: tasks.id, column: 'maybe', originBoardId: ideas.id })
    expect(heard.mock.calls[0][0].event.boards.toSorted()).toEqual([ideas.id, tasks.id].toSorted())
    const left = await morgan.openBoard(ideas.id)
    expect([left.notes.length, left.lines.length]).toEqual([1, 0])

    const undone = await morgan.undo(sent.change.id)
    expect(undone.value.boards.toSorted()).toEqual([ideas.id, tasks.id].toSorted())
    const back = await morgan.openBoard(ideas.id)
    expect([back.notes.length, back.lines.length]).toEqual([2, 1])
    expect(back.notes.find((n) => n.id === note.id)).toMatchObject({ column: null, x: 40 })
    expect((await morgan.openBoard(tasks.id)).notes).toEqual([])
    await expect(morgan.sendNote(note.id, ideas.id)).rejects.toBeInstanceOf(MorganError)
  })

  it('keeps a priority and when a card came into its column', async () => {
    const { morgan, ideas, tasks } = await boards()
    const card = (await morgan.createNote(tasks.id, { text: 'A', x: 0, y: 0, priority: 'important' })).value
    expect(card).toMatchObject({ column: 'maybe', priority: 'important' })
    expect(card.columnAt).toBe(card.createdAt)
    const within = await morgan.moveNote(card.id, 'maybe', 0)
    expect(within.value.columnAt).toBe(card.columnAt)
    const moved = await morgan.moveNote(card.id, 'done')
    expect(moved.value.columnAt).toBeGreaterThan(card.columnAt ?? 0)
    expect((await morgan.updateNote(card.id, { priority: 'low' })).value.priority).toBe('low')
    const loose = (await morgan.createNote(ideas.id, { text: 'B', x: 0, y: 0 })).value
    expect([loose.priority, loose.columnAt]).toEqual(['normal', null])
    await expect(morgan.updateNote(loose.id, { priority: 'low' })).rejects.toBeInstanceOf(MorganError)
    const sent = await morgan.sendNote(loose.id, tasks.id)
    expect(sent.value.columnAt).toBeGreaterThan(loose.createdAt ?? 0)
  })
})
