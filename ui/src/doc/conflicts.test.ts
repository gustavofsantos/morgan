import { createActor, waitFor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { BlockConflict } from '../session/changesCore'
import { conflictsMachine, excerpt, mergeRequest, MESSAGE_TEXT_CHARS, type ConflictApi } from './conflicts'

const conflict = (over: Partial<BlockConflict> = {}): BlockConflict => ({
  id: 'b1@abc', doc_id: 'doc-1', block_id: 'b1', session_id: 's1', writer: 'Ledger retry',
  before: 'Order stock', agent: 'Order 40 units', person: 'Order stock now', current: 'Order 40 units', detected_at: 1, ...over,
})

function start(initial: BlockConflict[], over: Partial<ConflictApi> = {}) {
  let list = initial
  const api: ConflictApi = {
    read: vi.fn(async () => list),
    keepBoth: vi.fn(async () => { list = [] }),
    dismiss: vi.fn(async () => { list = [] }),
    send: vi.fn(async () => null),
    ...over,
  }
  const actor = createActor(conflictsMachine, { input: { docId: 'doc-1', api, intervalMs: 5 } }).start()
  return { actor, api, context: () => actor.getSnapshot().context }
}

describe('conflicts machine', () => {
  it('shows the conflicts the core finds and none when there are none', async () => {
    const { actor, context } = start([conflict()])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    expect(context().conflicts[0]?.writer).toBe('Ledger retry')
    actor.stop()
    const empty = start([])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(empty.context().conflicts).toEqual([])
    empty.actor.stop()
  })

  it('opens the versions under a card and closes them again, one card at a time', async () => {
    const { actor, context } = start([conflict(), conflict({ id: 'b2@def', block_id: 'b2' })])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 2)
    actor.send({ type: 'COMPARE', id: 'b1@abc' })
    expect(context().comparing).toBe('b1@abc')
    actor.send({ type: 'COMPARE', id: 'b2@def' })
    expect(context().comparing).toBe('b2@def')
    actor.send({ type: 'COMPARE', id: 'b2@def' })
    expect(context().comparing).toBeNull()
    actor.stop()
  })

  it('keeps both versions and the card goes', async () => {
    const { actor, api } = start([conflict()])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    actor.send({ type: 'KEEP_BOTH', id: 'b1@abc' })
    await waitFor(actor, (snapshot) => snapshot.matches('idle') && snapshot.context.conflicts.length === 0)
    expect(api.keepBoth).toHaveBeenCalledWith('doc-1', 'b1@abc')
    actor.stop()
  })

  it('asks the agent to merge by sending its session both versions, then dismisses the card', async () => {
    const { actor, api } = start([conflict()])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    actor.send({ type: 'ASK', id: 'b1@abc' })
    await waitFor(actor, (snapshot) => snapshot.matches('idle') && snapshot.context.conflicts.length === 0)
    const [session, text] = vi.mocked(api.send).mock.calls[0] ?? []
    expect(session).toBe('s1')
    expect(text).toContain('Order 40 units')
    expect(text).toContain('Order stock now')
    expect(text).toContain('block b1')
    expect(api.dismiss).toHaveBeenCalledWith('doc-1', 'b1@abc')
    actor.stop()
  })

  it('cannot ask an agent that has no session, and says so while the card stays', async () => {
    const { actor, api, context } = start([conflict({ session_id: null })])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    actor.send({ type: 'ASK', id: 'b1@abc' })
    await waitFor(actor, (snapshot) => snapshot.context.error !== null)
    expect(context().error).toContain('no session')
    expect(api.send).not.toHaveBeenCalled()
    expect(context().conflicts).toHaveLength(1)
    actor.stop()
  })

  it('keeps the card and says why when an action fails', async () => {
    const { actor, context } = start([conflict()], { keepBoth: vi.fn(async () => { throw new Error('the block is gone') }) })
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    actor.send({ type: 'KEEP_BOTH', id: 'b1@abc' })
    await waitFor(actor, (snapshot) => snapshot.context.error === 'the block is gone')
    expect(context().conflicts).toHaveLength(1)
    expect(context().busy).toBeNull()
    actor.stop()
  })

  it('dismisses a card, and ignores an action on a card that is gone', async () => {
    const { actor, api } = start([conflict()])
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 1)
    actor.send({ type: 'DISMISS', id: 'nope' })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
    actor.send({ type: 'DISMISS', id: 'b1@abc' })
    await waitFor(actor, (snapshot) => snapshot.context.conflicts.length === 0)
    expect(api.dismiss).toHaveBeenCalledTimes(1)
    actor.stop()
  })
})

describe('words', () => {
  it('cuts long text in a request to the agent and in a heading', () => {
    const long = conflict({ agent: 'x'.repeat(MESSAGE_TEXT_CHARS + 100) })
    expect(mergeRequest(long).length).toBeLessThan(MESSAGE_TEXT_CHARS * 2 + 600)
    expect(excerpt('a  b\n c')).toBe('a b c')
    expect(excerpt('y'.repeat(80))).toHaveLength(60)
  })
})
