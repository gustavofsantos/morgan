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
    expect(board.title).toBe('Sem título')
    expect(board.columns.map((column) => column.name)).toEqual(['Talvez', 'Fazendo', 'Feito', 'Depois'])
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
})
