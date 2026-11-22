import { createActor, waitFor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { TurnChanges, TurnRevert, TurnSummary } from './changesCore'
import { changesMachine, shownTurn } from './changesMachine'

const changes = (turn: number): TurnChanges => ({ session_id: 's', turn, items: [{ doc_id: 'd', kind: 'doc', title: `Doc ${turn}`, placements: [], edits: [] }] })

function start(turns: TurnSummary[], options: { fail?: boolean; failRevert?: boolean } = {}) {
  const readTurns = vi.fn(async () => {
    if (options.fail) throw new Error('offline')
    return turns
  })
  const readChanges = vi.fn(async (_session: string, turn: number) => changes(turn))
  const revert = vi.fn(async (_session: string, turn: number): Promise<TurnRevert> => {
    if (options.failRevert) throw new Error('offline')
    return { session_id: 's', turn, reverted: [{ doc_id: 'd', target: 'block', target_id: 'b' }], skipped: [] }
  })
  const actor = createActor(changesMachine, { input: { sessionId: 's', readTurns, readChanges, revert, intervalMs: 5 } }).start()
  return { actor, readTurns, readChanges, revert, context: () => actor.getSnapshot().context }
}

describe('changes machine', () => {
  it('reads nothing until the workspace opens', () => {
    const { actor, readTurns } = start([{ turn: 1, docs: 1 }])
    expect(actor.getSnapshot().matches('idle')).toBe(true)
    expect(readTurns).not.toHaveBeenCalled()
  })

  it('shows the newest turn first', async () => {
    const { actor, readChanges, context } = start([{ turn: 2, docs: 1 }, { turn: 1, docs: 2 }])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.changes !== null)
    expect(context().changes?.turn).toBe(2)
    expect(readChanges).toHaveBeenCalledWith('s', 2)
    actor.stop()
  })

  it('shows the turn the reader picked, and goes back to the newest when it is cleared', async () => {
    const { actor, context } = start([{ turn: 2, docs: 1 }, { turn: 1, docs: 2 }])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.changes?.turn === 2)
    actor.send({ type: 'SELECT', turn: 1 })
    await waitFor(actor, (snapshot) => snapshot.context.changes?.turn === 1)
    expect(context().selected).toBe(1)
    actor.send({ type: 'SELECT', turn: null })
    await waitFor(actor, (snapshot) => snapshot.context.changes?.turn === 2)
    actor.stop()
  })

  it('has no changes when no turn edited anything', async () => {
    const { actor, readChanges, context } = start([])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.matches('waiting'))
    expect(context().changes).toBeNull()
    expect(readChanges).not.toHaveBeenCalled()
    actor.stop()
  })

  it('keeps reading while watched and stops when unwatched', async () => {
    const { actor, readTurns } = start([{ turn: 1, docs: 1 }])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, () => readTurns.mock.calls.length >= 3)
    actor.send({ type: 'UNWATCH' })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
    const seen = readTurns.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(readTurns.mock.calls.length).toBe(seen)
  })

  it('keeps what it shows when a read fails and says so', async () => {
    const { actor, context } = start([], { fail: true })
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.failed)
    expect(context().turns).toEqual([])
    actor.stop()
  })

  it('remembers a pick made before it was watching', async () => {
    const { actor, context } = start([{ turn: 2, docs: 1 }, { turn: 1, docs: 1 }])
    actor.send({ type: 'SELECT', turn: 1 })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.changes !== null)
    expect(context().changes?.turn).toBe(1)
    actor.stop()
  })
})

describe('shownTurn', () => {
  it('falls back to the newest when the pick is gone', () => {
    expect(shownTurn([{ turn: 3, docs: 1 }, { turn: 2, docs: 1 }], 2)).toBe(2)
    expect(shownTurn([{ turn: 3, docs: 1 }], 2)).toBe(3)
    expect(shownTurn([], 1)).toBeNull()
  })

  it('reverts the shown turn, keeps the result, and clears it when the reader moves on', async () => {
    const { actor, revert, context } = start([{ turn: 2, docs: 1 }, { turn: 1, docs: 1 }])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.changes?.turn === 2)
    actor.send({ type: 'REVERT' })
    await waitFor(actor, (snapshot) => snapshot.context.reverted !== null)
    expect(revert).toHaveBeenCalledWith('s', 2)
    expect(context().reverted?.reverted).toHaveLength(1)
    actor.send({ type: 'SELECT', turn: 1 })
    expect(context().reverted).toBeNull()
    actor.stop()
  })

  it('reports a failed revert and keeps showing the turn', async () => {
    const { actor, context } = start([{ turn: 1, docs: 1 }], { failRevert: true })
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.context.changes !== null)
    actor.send({ type: 'REVERT' })
    await waitFor(actor, (snapshot) => snapshot.context.revertFailed)
    expect(context().changes?.turn).toBe(1)
    actor.stop()
  })

  it('has nothing to revert when no turn edited anything', async () => {
    const { actor, revert } = start([])
    actor.send({ type: 'WATCH' })
    await waitFor(actor, (snapshot) => snapshot.matches('waiting'))
    actor.send({ type: 'REVERT' })
    expect(revert).not.toHaveBeenCalled()
    actor.stop()
  })
})
