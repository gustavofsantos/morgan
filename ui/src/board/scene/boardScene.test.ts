import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeCore } from '../../stories/fakeTransport'
import { openBoardScene, pollBoardScene } from './boardScene'
import { writeBoardOps } from '../core'

// The scene store against the in-memory fake core: open, write, poll, and another writer's op.
vi.mock('../../transport', async () => await import('../../stories/fakeTransport'))

const board = 'b-launch'
const node = (x: number) => ({ type: 'node', x, y: 0, w: 290, h: 230, z: 'a0', kind: 'doc', content_id: 'c-launch', mode: 'minimized', archived_at: null })

beforeEach(() => {
  resetFakeCore({ boardRecords: { [board]: { n1: node(0) } } })
})

describe('scene store over the fake core', () => {
  it('opens the board records at the core cursor', async () => {
    const store = await openBoardScene(board)
    expect(store.get('n1')?.fields.x).toBe(0)
    expect(store.records()).toHaveLength(1)
  })

  it('writes our batch and settles its echo on the next poll', async () => {
    const store = await openBoardScene(board)
    const onN1 = vi.fn()
    store.subscribe('n1', onN1)
    store.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 120 } }])
    await pollBoardScene(board, store)
    expect(store.get('n1')?.fields.x).toBe(120)
    expect(onN1).toHaveBeenCalledTimes(1)
    expect(store.cursor).toBeGreaterThan(0)
  })

  it('applies another writer’s op on the poll, and a reopened board shows the same records', async () => {
    const first = await openBoardScene(board)
    const second = await openBoardScene(board)
    second.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 300 } }])
    await pollBoardScene(board, first)
    expect(first.get('n1')?.fields.x).toBe(300)
    const reopened = await openBoardScene(board)
    expect(reopened.get('n1')?.fields.x).toBe(300)
  })

  it('undoes our batch in the core, so a fresh open sees the inverse', async () => {
    const store = await openBoardScene(board)
    store.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 120 } }])
    await pollBoardScene(board, store)
    expect(store.undo()).toBe(true)
    await pollBoardScene(board, store)
    expect((await openBoardScene(board)).get('n1')?.fields.x).toBe(0)
  })

  it('writes raw batches through core.ts and returns the seq range', async () => {
    const result = await writeBoardOps(board, 'raw-1', [{ recordId: 'n1', recordType: 'node', set: { y: 40 } }])
    expect(result.seqLast).toBeGreaterThanOrEqual(result.seqFirst)
  })
})
