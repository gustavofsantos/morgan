import type { Note } from '@morgan/protocol'
import { describe, expect, it, vi } from 'vitest'

import { Morgan, MorganError, createMemoryClient } from './index'

describe('the in-memory Morgan', () => {
  it('creates, lists, renames, archives and undoes like the core', async () => {
    const client = createMemoryClient()
    const morgan = new Morgan(client)
    const heard = vi.fn()
    const stop = client.subscribe(heard)

    const { value: board, change } = await morgan.createBoard('  ', 'taskboard')
    expect(board.title).toBe('Untitled')
    expect(board.statuses.map((status) => status.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'Done', 'Canceled'])
    expect(board.prefix).toBe('UNT')
    expect(change.author).toEqual({ kind: 'person' })

    await morgan.renameBoard(board.id, 'Redesenho do checkout')
    const archived = await morgan.archiveBoard(board.id)
    expect(await morgan.listBoards()).toEqual([])
    await expect(morgan.openBoard(board.id)).rejects.toBeInstanceOf(MorganError)

    await morgan.undo(archived.change.id)
    const [restored] = await morgan.listBoards()
    expect(restored.title).toBe('Redesenho do checkout')
    await morgan.undo(change.id)
    expect(await morgan.listBoards()).toEqual([])
    expect(heard).toHaveBeenCalledTimes(5)
    stop()
  })

  it('orders by last opening and hears agents, deep links and reconnects', async () => {
    const client = createMemoryClient([{ title: 'A' }, { title: 'B' }])
    const morgan = new Morgan(client)
    const [b, a] = await morgan.listBoards()
    expect([b.title, a.title]).toEqual(['B', 'A'])
    const content = await morgan.openBoard(a.id)
    expect(content.board.openedAt).not.toBeNull()
    expect((await morgan.listBoards())[0].title).toBe('A')

    const signals = vi.fn()
    client.subscribe(signals)
    await client.asAgent('Claude Code', { cmd: 'createBoard', args: { title: 'Do agente', layout: 'whiteboard' } })
    expect(signals.mock.calls[0][0].event.change.author).toEqual({ kind: 'agent', name: 'Claude Code' })
    client.reconnect()
    expect(signals).toHaveBeenLastCalledWith({ kind: 'reconnected' })

    const opened = vi.fn()
    client.onOpen(opened)
    client.open(a.address)
    expect(opened).toHaveBeenCalledWith(a.address)
    await client.copyText(a.address)
    expect(client.copied).toEqual([a.address])
  })

  it('refuses what does not exist', async () => {
    const morgan = new Morgan(createMemoryClient())
    await expect(morgan.read('morgan://board/nope')).rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.read('nope')).rejects.toMatchObject({ code: 'invalid' })
    await expect(morgan.read('morgan://note/nope')).rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.read('morgan://change/nope')).rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.archive('morgan://change/nope')).rejects.toMatchObject({ code: 'invalid' })
    await expect(morgan.undo('nope')).rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.renameBoard('nope', 'x')).rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.client.request({ cmd: 'createNote', args: { board: 'x', note: { text: '', x: 0, y: 0 } } }))
      .rejects.toMatchObject({ code: 'not_found' })
    await expect(morgan.client.request({ cmd: 'nope' } as never)).rejects.toMatchObject({ code: 'invalid' })
    expect(MorganError.from({ code: 'internal', message: 'x' }).code).toBe('internal')
    expect(MorganError.from('boom').code).toBe('unavailable')
  })

  it('keeps notes and lines like the core, with Undo across them', async () => {
    const client = createMemoryClient([{ title: 'Lançamento da liquidação de verão' }])
    const morgan = new Morgan(client)
    const [board] = await morgan.listBoards()
    const { value: a } = await morgan.createNote(board.id, { text: 'Checklist de lançamento', x: 10, y: 20 })
    expect([a.color, a.w, a.h, a.z]).toEqual(['yellow', 260, 64, 1])
    const { value: b } = await client.asAgent('Claude Code', {
      cmd: 'createNote', args: { board: board.id, note: { text: 'Descrições de produtos', x: 300, y: 20 } },
    }) as { value: Note }
    expect([b.color, b.z]).toEqual(['blue', 2])
    const { value: line } = await morgan.createLine(board.id, a.id, b.id)
    await expect(morgan.createLine(board.id, a.id, a.id)).rejects.toMatchObject({ code: 'invalid' })

    const moved = await morgan.updateNote(a.id, { x: 40, text: 'Política de devoluções' })
    expect([moved.value.x, moved.value.y, moved.value.text]).toEqual([40, 20, 'Política de devoluções'])
    await expect(morgan.updateNote(a.id, { w: 10 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(morgan.updateNote(a.id, { x: Number.NaN })).rejects.toMatchObject({ code: 'invalid' })
    await expect(morgan.updateNote(a.id, { text: 'x'.repeat(20_001) })).rejects.toMatchObject({ code: 'invalid' })

    const removed = await morgan.archive(a.address)
    let open = await morgan.openBoard(board.id)
    expect([open.notes.length, open.lines.length]).toEqual([1, 0])
    await morgan.undo(removed.change.id)
    open = await morgan.openBoard(board.id)
    expect([open.notes.length, open.lines.length]).toEqual([2, 1])
    expect(await morgan.read(line.address)).toMatchObject({ kind: 'line', from: a.id })

    await morgan.updateNote(a.id, { x: 99 })
    const undone = await morgan.undo(moved.change.id)
    expect(undone.value.skipped).toEqual([a.address])
    expect(await morgan.read(a.address)).toMatchObject({ x: 99, text: 'Checklist de lançamento' })
    expect(await morgan.read(undone.change.address)).toMatchObject({ kind: 'change', reverts: moved.change.id })
  })

  it('reverts what an agent did as one change and names the notes it wrote', async () => {
    const client = createMemoryClient([{ title: 'Loja' }])
    const morgan = new Morgan(client)
    const [board] = await morgan.listBoards()
    const mine = await morgan.createNote(board.id, { text: 'Minha', x: 0, y: 0 })
    const heard = vi.fn()
    client.subscribe(heard)
    const made = await client.asAgent('Cursor', { cmd: 'createNote', args: { board: board.id, note: { text: 'Do agente', x: 0, y: 90 } } }) as { change: { id: string } }
    const edited = await client.asAgent('Cursor', { cmd: 'updateNote', args: { note: mine.value.id, patch: { text: 'Minha, revisada' } } }) as { change: { id: string } }
    const [{ event }] = heard.mock.calls.map(([signal]) => signal as { event: { notes: string[]; change: { connection: string } } })
    expect(event.notes).toHaveLength(1)
    expect(event.change.connection).toBe('memory:Cursor')

    const reverted = await morgan.revert([made.change.id, edited.change.id])
    expect(reverted.change.reverts).toBe(edited.change.id)
    const content = await morgan.openBoard(board.id)
    expect(content.notes.map((note) => note.text)).toEqual(['Minha'])
    await expect(morgan.revert([])).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.revert(['nope'])).rejects.toBeInstanceOf(MorganError)
  })

  it('searches every word without case or accents, the current board first', async () => {
    const client = createMemoryClient([{ title: 'Loja Ação' }, { title: 'Outro' }])
    const morgan = new Morgan(client)
    const [outro, loja] = await morgan.listBoards()
    await morgan.createNote(loja.id, { text: 'Política de devoluções', x: 0, y: 0 })
    await morgan.createNote(outro.id, { text: 'POLITICA de frete', x: 0, y: 0 })
    const found = await morgan.search('politica', loja.id)
    expect(found.notes.map((hit) => hit.boardTitle)).toEqual(['Loja Ação', 'Outro'])
    expect((await morgan.search('frete política')).notes).toHaveLength(1)
    expect((await morgan.search('acao')).boards.map((board) => board.title)).toEqual(['Loja Ação'])
    expect(await morgan.search('   ')).toEqual({ boards: [], notes: [], tasks: [] })
  })

  it('keeps an agent\'s writes in its work until it gives the token back', async () => {
    const client = createMemoryClient([{ title: 'Loja' }])
    const morgan = new Morgan(client)
    const [board] = await morgan.listBoards()
    const heard = vi.fn()
    client.subscribe(heard)

    const loose = await client.asAgent('Cursor', { cmd: 'createNote', args: { board: board.id, note: { text: 'a', x: 0, y: 0 } } })
    expect((loose as { change: { work: string | null } }).change.work).toBeNull()
    const work = client.startWork('Cursor', board.id)
    expect(heard).toHaveBeenLastCalledWith({ kind: 'work', work })
    expect(await morgan.listWorks()).toEqual([work])
    const inWork = await client.asAgent('Cursor', { cmd: 'createNote', args: { board: board.id, note: { text: 'b', x: 0, y: 0 } } })
    expect((inWork as { change: { work: string | null } }).change.work).toBe(work.id)

    client.endWork(work.id)
    client.endWork(work.id)
    const ended = heard.mock.calls.filter(([signal]) => signal.kind === 'work').map(([signal]) => signal.work)
    expect(ended).toHaveLength(2)
    expect(ended[1].endedAt).not.toBeNull()
    expect(await morgan.listWorks()).toEqual([])
  })
})
