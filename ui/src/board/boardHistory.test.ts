import { describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise } from 'xstate'
import { boardHistoryMachine } from './boardHistory'
import type { HistoryEntry, HistoryPage } from './core'
import type { OpenBoard } from './openBoard'

const entry = (seq: number, summary = 'moved 12 items'): HistoryEntry => ({
  batchId: `batch-${seq}`, seqFirst: seq, seqLast: seq, ts: 1_700_000_000_000 + seq,
  writer: { kind: 'person', name: 'You', sessionId: null, turn: null }, summary, ops: 1,
})
const version = { id: 'b1' } as OpenBoard

type Fakes = {
  list?: (input: { boardId: string; before?: number | undefined }) => Promise<HistoryPage>
  openVersion?: (input: { boardId: string; atSeq: number }) => Promise<OpenBoard>
  restore?: (input: { boardId: string; atSeq: number }) => Promise<{ seqFirst: number; seqLast: number } | null>
}

function start(fakes: Fakes = {}) {
  const list = vi.fn(fakes.list ?? (async () => ({ entries: [entry(9), entry(5)], nextBefore: null })))
  const openVersion = vi.fn(fakes.openVersion ?? (async () => version))
  const restore = vi.fn(fakes.restore ?? (async () => ({ seqFirst: 12, seqLast: 14 })))
  const actor = createActor(
    boardHistoryMachine.provide({
      actors: {
        list: fromPromise(({ input }) => list(input)),
        openVersion: fromPromise(({ input }) => openVersion(input)),
        restore: fromPromise(({ input }) => restore(input)),
      },
    }),
    { input: { boardId: 'b1' } },
  ).start()
  return { actor, list, openVersion, restore }
}

type Actor = ReturnType<typeof start>['actor']
type OpenState = 'idle' | 'loading' | 'loadingMore' | 'opening' | 'restoring' | 'undoing' | 'viewing'
const reach = (actor: Actor, state: OpenState) => vi.waitFor(() => expect(actor.getSnapshot().matches({ open: state })).toBe(true))

describe('board history', () => {
  it('lists the board when opened and stamps the clock', async () => {
    const { actor, list } = start()
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    expect(list).toHaveBeenCalledWith({ boardId: 'b1' })
    expect(actor.getSnapshot().context.entries.map((e) => e.seqLast)).toEqual([9, 5])
    expect(actor.getSnapshot().context.now).toBeGreaterThan(0)
  })

  it('opens a version, switches to another, and goes back to now', async () => {
    const { actor, openVersion } = start()
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'SELECT', entry: entry(5) })
    await reach(actor, 'viewing')
    expect(openVersion).toHaveBeenCalledWith({ boardId: 'b1', atSeq: 5 })
    expect(actor.getSnapshot().context.version).toBe(version)
    actor.send({ type: 'SELECT', entry: entry(9) })
    await reach(actor, 'viewing')
    expect(openVersion).toHaveBeenLastCalledWith({ boardId: 'b1', atSeq: 9 })
    actor.send({ type: 'BACK_TO_NOW' })
    expect(actor.getSnapshot().context).toMatchObject({ selected: null, version: null })
  })

  it('goes back to now when closed while a version is open', async () => {
    const { actor } = start()
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'SELECT', entry: entry(5) })
    await reach(actor, 'viewing')
    actor.send({ type: 'CLOSE' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    expect(actor.getSnapshot().context.version).toBeNull()
  })

  it('restores the open version, lists again, and undoes the restore', async () => {
    const { actor, restore, list } = start()
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'SELECT', entry: entry(5) })
    await reach(actor, 'viewing')
    actor.send({ type: 'RESTORE' })
    await reach(actor, 'idle')
    expect(restore).toHaveBeenCalledWith({ boardId: 'b1', atSeq: 5 })
    expect(actor.getSnapshot().context).toMatchObject({ version: null, restored: { seqFirst: 12, seqLast: 14 } })
    expect(list).toHaveBeenCalledTimes(2)
    actor.send({ type: 'UNDO_RESTORE' })
    await vi.waitFor(() => expect(restore).toHaveBeenLastCalledWith({ boardId: 'b1', atSeq: 11 }))
    await reach(actor, 'idle')
    expect(actor.getSnapshot().context.restored).toBeNull()
  })

  it('pages older entries and stops at the first batch', async () => {
    const { actor, list } = start({
      list: async ({ before }) => (before === undefined ? { entries: [entry(9)], nextBefore: 9 } : { entries: [entry(4)], nextBefore: null }),
    })
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'MORE' })
    await vi.waitFor(() => expect(actor.getSnapshot().context.entries).toHaveLength(2))
    expect(list).toHaveBeenLastCalledWith({ boardId: 'b1', before: 9 })
    await reach(actor, 'idle')
    actor.send({ type: 'MORE' })
    expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true)
  })

  it('reports errors and stays usable', async () => {
    const { actor } = start({
      list: async () => { throw new Error('store locked') },
      openVersion: async () => { throw new Error('no such seq') },
      restore: async () => { throw new Error('board missing') },
    })
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    expect(actor.getSnapshot().context.error).toContain('store locked')
    actor.send({ type: 'SELECT', entry: entry(5) })
    await reach(actor, 'idle')
    expect(actor.getSnapshot().context).toMatchObject({ selected: null, version: null })
    expect(actor.getSnapshot().context.error).toContain('no such seq')
  })

  it('keeps the version open when a restore fails, and leaves a failed undo listed', async () => {
    let fail = false
    const { actor } = start({
      restore: async () => {
        if (fail) throw new Error('board missing')
        return { seqFirst: 3, seqLast: 3 }
      },
    })
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'SELECT', entry: entry(5) })
    await reach(actor, 'viewing')
    fail = true
    actor.send({ type: 'RESTORE' })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('board missing'))
    expect(actor.getSnapshot().matches({ open: 'viewing' })).toBe(true)
    fail = false
    actor.send({ type: 'RESTORE' })
    await reach(actor, 'idle')
    fail = true
    actor.send({ type: 'UNDO_RESTORE' })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('board missing'))
    expect(actor.getSnapshot().context.restored).toEqual({ seqFirst: 3, seqLast: 3 })
  })

  it('can go back to now while a version is still opening', async () => {
    const { actor } = start({ openVersion: () => new Promise(() => undefined) })
    actor.send({ type: 'OPEN' })
    await reach(actor, 'idle')
    actor.send({ type: 'SELECT', entry: entry(5) })
    actor.send({ type: 'SELECT', entry: entry(9) })
    expect(actor.getSnapshot().context.selected?.seqLast).toBe(9)
    actor.send({ type: 'BACK_TO_NOW' })
    expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true)
  })
})
