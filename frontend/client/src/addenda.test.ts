import type { Addendum, Export, Note, Written } from '@morgan/protocol'
import { describe, expect, it, vi } from 'vitest'

import { Morgan, MorganError, createMemoryClient } from './index'

async function shop() {
  const client = createMemoryClient([{ title: 'Loja' }])
  const morgan = new Morgan(client)
  const [board] = await morgan.listBoards()
  const note = (await morgan.createNote(board.id, { text: 'Política de devoluções', x: 0, y: 0 })).value
  return { client, morgan, board, note }
}

const agentAdds = async (client: ReturnType<typeof createMemoryClient>, name: string, note: string, text: string) =>
  (await client.asAgent(name, { cmd: 'addAddendum', args: { note, text } }) as Written<Addendum>).value

describe('addenda in the in-memory Morgan', () => {
  it('adds dated addenda without touching the note, oldest first', async () => {
    const { client, morgan, board, note } = await shop()
    const heard = vi.fn()
    client.subscribe(heard)
    const mine = await morgan.addAddendum(note.id, '  Combinado com o atendimento  ')
    const theirs = await agentAdds(client, 'Cursor', note.id, 'PR https://github.com/loja/site/pull/7')
    expect(mine.value).toMatchObject({ text: 'Combinado com o atendimento', author: { kind: 'person' }, noteId: note.id })
    expect(mine.value.address).toBe(`morgan://addendum/${mine.value.id}`)
    const read = await morgan.read(note.address) as Note
    expect({ ...read, addenda: [] }).toEqual({ kind: 'note', ...note })
    expect(read.addenda.map((addendum) => addendum.id)).toEqual([mine.value.id, theirs.id])
    const content = await morgan.openBoard(board.id)
    expect(content.notes[0].addenda).toHaveLength(2)
    const [{ event }] = heard.mock.calls.map(([signal]) => signal as { event: { addenda: string[]; notes: string[] } })
    expect(event).toMatchObject({ addenda: [mine.value.id], notes: [] })
    await expect(morgan.addAddendum(note.id, '   ')).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.addAddendum(note.id, 'x'.repeat(2001))).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.addAddendum('nope', 'a')).rejects.toBeInstanceOf(MorganError)
  })

  it('lets an agent remove only the addenda it added, and Undo brings them back', async () => {
    const { client, morgan, note } = await shop()
    const mine = (await morgan.addAddendum(note.id, 'Da pessoa')).value
    const gemini = await agentAdds(client, 'Gemini', note.id, 'Do Gemini')
    const cursor = await agentAdds(client, 'Cursor', note.id, 'Do Cursor')
    const refuse = (addendum: string) => client.asAgent('Cursor', { cmd: 'removeAddendum', args: { addendum } })
    await expect(refuse(mine.id)).rejects.toMatchObject({ code: 'not_author', message: expect.stringContaining('da pessoa') })
    await expect(refuse(gemini.id)).rejects.toMatchObject({ code: 'not_author', message: expect.stringContaining('de Gemini') })
    const removed = await client.asAgent('Cursor', { cmd: 'removeAddendum', args: { addendum: cursor.id } }) as Written<Addendum>
    expect(removed.value.archivedAt).not.toBeNull()
    expect(await morgan.read(cursor.address)).toMatchObject({ kind: 'addendum', archivedAt: removed.value.archivedAt })
    const gone = await morgan.removeAddendum(gemini.id)
    let read = await morgan.read(note.address) as { addenda: Addendum[] }
    expect(read.addenda.map((addendum) => addendum.text)).toEqual(['Da pessoa'])
    await morgan.undo(gone.change.id)
    read = await morgan.read(note.address) as { addenda: Addendum[] }
    expect(read.addenda.map((addendum) => addendum.text)).toEqual(['Da pessoa', 'Do Gemini'])
    await expect(morgan.archive(mine.address)).rejects.toBeInstanceOf(MorganError)
  })

  it('hides the addenda of an archived note and sends them with the note', async () => {
    const { client, morgan, board, note } = await shop()
    await morgan.addAddendum(note.id, 'Branch feat/exportar-quadro')
    const tasks = (await morgan.createBoard('Tarefas', 'taskboard')).value
    const sent = await morgan.sendNote(note.id, tasks.id)
    let content = await morgan.openBoard(tasks.id)
    expect(content.notes[0].addenda.map((addendum) => addendum.boardId)).toEqual([tasks.id])
    await morgan.undo(sent.change.id)
    content = await morgan.openBoard(board.id)
    expect(content.notes[0].addenda.map((addendum) => addendum.boardId)).toEqual([board.id])
    const archived = await morgan.archive(note.address)
    expect((await morgan.openBoard(board.id)).notes).toEqual([])
    await morgan.undo(archived.change.id)
    expect((await morgan.openBoard(board.id)).notes[0].addenda).toHaveLength(1)
    expect((await morgan.search('exportar')).notes).toEqual([])
    const exported = await client.request({ cmd: 'export' }) as Export
    expect(exported.version).toBe(3)
    expect(exported.boards[0].notes[0].addenda).toHaveLength(1)
  })

  it('opens only http(s) links and notes them', async () => {
    const client = createMemoryClient()
    await client.openUrl('https://example.com/a')
    await expect(client.openUrl('file:///etc/passwd')).rejects.toBeInstanceOf(MorganError)
    expect(client.visited).toEqual(['https://example.com/a'])
  })
})
