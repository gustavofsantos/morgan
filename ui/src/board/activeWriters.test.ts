import { createActor, waitFor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { ActiveWriter } from '../session/changesCore'
import { activeWritersMachine, writerFor } from './activeWriters'

const writer = (over: Partial<ActiveWriter> = {}): ActiveWriter => ({ session_id: 's', doc_id: 'doc-1', target_id: 'b1', writer_name: 'Ledger retry', ...over })

describe('active writers machine', () => {
  it('reads at once and again on each tick, keeping the same list when nothing changed', async () => {
    const read = vi.fn(async () => [writer()])
    const actor = createActor(activeWritersMachine, { input: { read, intervalMs: 5 } }).start()
    await waitFor(actor, (snapshot) => snapshot.context.writers.length === 1)
    const first = actor.getSnapshot().context.writers
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(actor.getSnapshot().context.writers).toBe(first)
    actor.stop()
  })

  it('shows the marks go away when the core stops listing them', async () => {
    let list = [writer()]
    const actor = createActor(activeWritersMachine, { input: { read: async () => list, intervalMs: 5 } }).start()
    await waitFor(actor, (snapshot) => snapshot.context.writers.length === 1)
    list = []
    await waitFor(actor, (snapshot) => snapshot.context.writers.length === 0)
    expect(actor.getSnapshot().context.writers).toEqual([])
    actor.stop()
  })

  it('keeps the marks as they were when a read fails, and stops reading when stopped', async () => {
    let fail = false
    const read = vi.fn(async () => {
      if (fail) throw new Error('offline')
      return [writer()]
    })
    const actor = createActor(activeWritersMachine, { input: { read, intervalMs: 5 } }).start()
    await waitFor(actor, (snapshot) => snapshot.context.writers.length === 1)
    fail = true
    const before = read.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(read.mock.calls.length).toBeGreaterThan(before)
    expect(actor.getSnapshot().context.writers).toHaveLength(1)
    actor.stop()
    const seen = read.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(read.mock.calls.length).toBe(seen)
  })
})

describe('writerFor', () => {
  const node = { id: 'n1', contentId: 'doc-1' }
  it('names the writer of a node by its content, or by the node on the board', () => {
    expect(writerFor([writer()], node, 'board')).toBe('Ledger retry')
    expect(writerFor([writer({ doc_id: 'board', target_id: 'n1', writer_name: 'Stock check' })], node, 'board')).toBe('Stock check')
  })

  it('names nobody for a node nobody is writing to, and falls back for a nameless writer', () => {
    expect(writerFor([writer({ doc_id: 'other' })], node, 'board')).toBeUndefined()
    expect(writerFor([writer({ doc_id: 'board', target_id: 'other' })], node, 'board')).toBeUndefined()
    expect(writerFor([writer({ writer_name: '' })], node, 'board')).toBe('An agent')
  })
})
