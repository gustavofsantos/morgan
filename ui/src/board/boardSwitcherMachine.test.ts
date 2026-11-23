import { describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise } from 'xstate'
import type { BoardInfo } from './core'
import { boardSwitcherMachine, sortBoards, type BoardCommand } from './boardSwitcherMachine'

const board = (id: string, patch: Partial<BoardInfo> = {}): BoardInfo => ({
  board_id: id, title: id, pinned: false, archived_at: null, node_count: 0, updated_at: 1, ...patch,
})

function switcher(boards: BoardInfo[], answer: (command: BoardCommand) => BoardInfo[] = () => boards) {
  const list = vi.fn(async () => boards)
  const run = vi.fn(answer)
  const actor = createActor(boardSwitcherMachine.provide({
    actors: {
      list: fromPromise(list),
      run: fromPromise(async ({ input }) => run(input)),
    },
  })).start()
  return { actor, list, run }
}

describe('board switcher machine', () => {
  it('stays closed until opened, then lists the boards', async () => {
    const { actor, list } = switcher([board('a')])
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    expect(list).not.toHaveBeenCalled()

    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))
    expect(actor.getSnapshot().context.boards.map((b) => b.board_id)).toEqual(['a'])
  })

  it('runs a command, then shows the boards the core returns', async () => {
    const after = [board('a', { title: 'Summer sale launch' })]
    const { actor, run } = switcher([board('a')], () => after)
    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))

    actor.send({ type: 'COMMAND', command: { kind: 'rename', boardId: 'a', title: 'Summer sale launch' } })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))

    expect(run).toHaveBeenCalledWith({ kind: 'rename', boardId: 'a', title: 'Summer sale launch' })
    expect(actor.getSnapshot().context.boards).toEqual(after)
    expect(actor.getSnapshot().context.pending).toBeNull()
  })

  it('keeps the list and reports the error when a command fails', async () => {
    const { actor } = switcher([board('a')], () => { throw new Error('a board needs a title') })
    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))

    actor.send({ type: 'COMMAND', command: { kind: 'rename', boardId: 'a', title: ' ' } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('a board needs a title'))
    expect(actor.getSnapshot().context.boards.map((b) => b.board_id)).toEqual(['a'])
    expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true)
  })

  it('edits one name at a time and cancels the edit', async () => {
    const { actor } = switcher([board('a'), board('b')])
    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))

    actor.send({ type: 'RENAME_START', boardId: 'a' })
    expect(actor.getSnapshot().context.renamingId).toBe('a')
    actor.send({ type: 'RENAME_START', boardId: 'b' })
    expect(actor.getSnapshot().context.renamingId).toBe('b')
    actor.send({ type: 'RENAME_CANCEL' })
    expect(actor.getSnapshot().context.renamingId).toBeNull()
  })

  it('clears an inline edit when the switcher closes', async () => {
    const { actor } = switcher([board('a')])
    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))
    actor.send({ type: 'RENAME_START', boardId: 'a' })

    actor.send({ type: 'CLOSE' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    expect(actor.getSnapshot().context.renamingId).toBeNull()
  })

  it('reports a listing failure without losing the switcher', async () => {
    const actor = createActor(boardSwitcherMachine.provide({
      actors: {
        list: fromPromise(async (): Promise<BoardInfo[]> => { throw new Error('store locked') }),
        run: fromPromise(async (): Promise<BoardInfo[]> => []),
      },
    })).start()
    actor.send({ type: 'OPEN' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))
    expect(actor.getSnapshot().context.error).toContain('store locked')
  })

  it('puts pinned boards first and keeps the rest in order', () => {
    const sorted = sortBoards([board('a'), board('b', { pinned: true }), board('c'), board('d', { pinned: true })])
    expect(sorted.map((b) => b.board_id)).toEqual(['b', 'd', 'a', 'c'])
  })
})
