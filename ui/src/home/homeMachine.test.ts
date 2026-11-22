import { describe, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise } from 'xstate'
import type { BoardInfo } from '../board/core'
import { homeMachine, type HomeCommand } from './homeMachine'
import type { HomeData } from './homeList'

const board: BoardInfo = { board_id: 'b1', title: 'Summer sale launch', pinned: false, archived_at: null, node_count: 3, updated_at: 1 }
const data = (title: string): HomeData => ({ boards: [{ ...board, title }], tags: [], tagsByBoard: new Map(), untagged: new Set(), loadedAt: 0 })

function start(overrides: {
  load?: () => Promise<HomeData>
  run?: (command: HomeCommand) => Promise<{ data: HomeData; createdId: string | null }>
  watch?: (changed: () => void) => () => void
} = {}) {
  const openBoard = vi.fn()
  const actor = createActor(
    homeMachine.provide({
      actors: {
        load: fromPromise(async () => (overrides.load ?? (async () => data('Loaded')))()),
        run: fromPromise(async ({ input }) => (overrides.run ?? (async () => ({ data: data('Ran'), createdId: null })))(input)),
        watch: fromCallback(({ sendBack }) => (overrides.watch ?? (() => () => undefined))(() => sendBack({ type: 'CHANGED' }))),
      },
    }),
    { input: { openBoard } },
  ).start()
  return { actor, openBoard }
}

describe('home machine', () => {
  it('loads the boards and shows them', async () => {
    const { actor } = start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Loaded')
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('shows the error and keeps an empty list when the load fails', async () => {
    const { actor } = start({ load: async () => { throw new Error('store locked') } })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.error).toContain('store locked')
    expect(actor.getSnapshot().context.data.boards).toEqual([])
  })

  it('retries a failed load, and clears the error when it lands', async () => {
    let fail = true
    const { actor } = start({ load: async () => { if (fail) throw new Error('store locked'); return data('Back') } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('store locked'))
    fail = false
    actor.send({ type: 'RETRY' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Back')
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('reloads when the store changes while Home is open', async () => {
    let calls = 0
    let fire: () => void = () => undefined
    const { actor } = start({
      load: async () => data(`load ${++calls}`),
      watch: (changed) => {
        fire = changed
        return () => undefined
      },
    })
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('load 1'))
    fire()
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('load 2'))
    expect(actor.getSnapshot().matches('ready')).toBe(true)
  })

  it('loads again when a change lands while the first load is in flight', async () => {
    let calls = 0
    let fire: () => void = () => undefined
    let finishFirst: () => void = () => undefined
    const { actor } = start({
      load: () => {
        calls += 1
        if (calls === 1) return new Promise<HomeData>((resolve) => { finishFirst = () => resolve(data('first')) })
        return Promise.resolve(data('second'))
      },
      watch: (changed) => {
        fire = changed
        return () => undefined
      },
    })
    await vi.waitFor(() => expect(calls).toBe(1))
    fire()
    finishFirst()
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('second'))
    expect(calls).toBe(2)
    expect(actor.getSnapshot().matches('ready')).toBe(true)
  })

  it('runs a command, then shows the list it returns', async () => {
    const run = vi.fn<(command: HomeCommand) => Promise<{ data: HomeData; createdId: string | null }>>(async () => ({ data: data('Pinned'), createdId: null }))
    const { actor, openBoard } = start({ run })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'COMMAND', command: { kind: 'pin', boardId: 'b1', pinned: true } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Pinned'))
    expect(run).toHaveBeenCalledWith({ kind: 'pin', boardId: 'b1', pinned: true })
    expect(openBoard).not.toHaveBeenCalled()
    expect(actor.getSnapshot().matches('ready')).toBe(true)
  })

  it('shows a duplicate in the list without opening it', async () => {
    const run = vi.fn<(command: HomeCommand) => Promise<{ data: HomeData; createdId: string | null }>>(async () => ({ data: data('Copy'), createdId: null }))
    const { actor, openBoard } = start({ run })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'COMMAND', command: { kind: 'duplicate', boardId: 'b1' } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Copy'))
    expect(run).toHaveBeenCalledWith({ kind: 'duplicate', boardId: 'b1' })
    expect(openBoard).not.toHaveBeenCalled()
  })

  it('opens the board a create made', async () => {
    const { actor, openBoard } = start({ run: async () => ({ data: data('New'), createdId: 'new-id' }) })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'COMMAND', command: { kind: 'create' } })
    await vi.waitFor(() => expect(openBoard).toHaveBeenCalledWith('new-id'))
  })

  it('keeps the list and reports the error when a command fails', async () => {
    const { actor, openBoard } = start({ run: async () => { throw new Error('title is empty') } })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'COMMAND', command: { kind: 'rename', boardId: 'b1', title: ' ' } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('title is empty'))
    expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Loaded')
    expect(actor.getSnapshot().context.pending).toBeNull()
    expect(openBoard).not.toHaveBeenCalled()
  })

  it('filters, collapses tag rows, and opens one row menu at a time', async () => {
    const { actor } = start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'FILTER', filter: { kind: 'pinned' } })
    expect(actor.getSnapshot().context.filter).toEqual({ kind: 'pinned' })
    actor.send({ type: 'TOGGLE_TAG', tagId: 't1' })
    expect(actor.getSnapshot().context.collapsed).toEqual(['t1'])
    actor.send({ type: 'TOGGLE_TAG', tagId: 't1' })
    expect(actor.getSnapshot().context.collapsed).toEqual([])
    actor.send({ type: 'MENU', boardId: 'b1' })
    expect(actor.getSnapshot().context.menuFor).toBe('b1')
    actor.send({ type: 'MENU', boardId: null })
    expect(actor.getSnapshot().context.menuFor).toBeNull()
  })

  it('starts a rename from the menu and cancels it', async () => {
    const { actor } = start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'MENU', boardId: 'b1' })
    actor.send({ type: 'RENAME_START', boardId: 'b1' })
    expect(actor.getSnapshot().context.renamingId).toBe('b1')
    expect(actor.getSnapshot().context.menuFor).toBeNull()
    actor.send({ type: 'RENAME_CANCEL' })
    expect(actor.getSnapshot().context.renamingId).toBeNull()
  })

  it('opens the tag editor for one row, and closes it', async () => {
    const { actor } = start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'MENU', boardId: 'b1' })
    actor.send({ type: 'TAGS_START', boardId: 'b1' })
    expect(actor.getSnapshot().context.tagEditFor).toBe('b1')
    expect(actor.getSnapshot().context.menuFor).toBeNull()
    actor.send({ type: 'TAGS_CANCEL' })
    expect(actor.getSnapshot().context.tagEditFor).toBeNull()
  })

  it('applies a tag through the command, and keeps the editor open', async () => {
    const run = vi.fn<(command: HomeCommand) => Promise<{ data: HomeData; createdId: string | null }>>(async () => ({ data: data('Tagged'), createdId: null }))
    const { actor } = start({ run })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'TAGS_START', boardId: 'b1' })
    actor.send({ type: 'COMMAND', command: { kind: 'tag', boardId: 'b1', tagId: 't1' } })
    await vi.waitFor(() => expect(actor.getSnapshot().context.data.boards[0]?.title).toBe('Tagged'))
    expect(run).toHaveBeenCalledWith({ kind: 'tag', boardId: 'b1', tagId: 't1' })
    expect(actor.getSnapshot().context.tagEditFor).toBe('b1')
  })

  it('stops watching the store when stopped', async () => {
    const stop = vi.fn()
    const { actor } = start({ watch: () => stop })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.stop()
    expect(stop).toHaveBeenCalledTimes(1)
  })
})
