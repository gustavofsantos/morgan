import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeCore } from '../../stories/fakeTransport'
import { openBoardScene, pollBoardScene } from './boardScene'
import { writeBoardOps } from '../core'
import { toBase64 } from '../base64'
import { scalar, type ContentDoc } from '../content'

// An open board against the in-memory fake core: open, write, poll, and another writer's op.
vi.mock('../../transport', async () => await import('../../stories/fakeTransport'))
vi.mock('../automerge', () => import('../../test/automergeMock'))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

const boardId = 'b-launch'
const node = (x: number) => ({ type: 'node', x, y: 0, w: 290, h: 230, z: 'a0', kind: 'doc', content_id: 'c-launch', mode: 'minimized', archived_at: null })

beforeEach(() => {
  resetFakeCore({ boardRecords: { [boardId]: { [boardId]: { type: 'board', title: 'Summer sale launch' }, n1: node(0) } } })
})

describe('an open board over the fake core', () => {
  it('opens the board records at the core cursor', async () => {
    const board = await openBoardScene(boardId)
    expect(board.id).toBe(boardId)
    expect(board.scene.get('n1')?.fields.x).toBe(0)
    expect(board.scene.records()).toHaveLength(2)
    expect(board.view.getSnapshot().title).toBe('Summer sale launch')
  })

  it('opens the launch board when no board is named', async () => {
    const board = await openBoardScene(null)
    expect(board.id).toBe(boardId)
    expect(board.view.getSnapshot().nodes.map((item) => item.id)).toEqual(['n1'])
  })

  it('writes our batch and settles its echo on the next poll', async () => {
    const board = await openBoardScene(boardId)
    const onN1 = vi.fn()
    board.scene.subscribe('n1', onN1)
    board.scene.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 120 } }])
    await board.saves.idle()
    await pollBoardScene(board)
    expect(board.scene.get('n1')?.fields.x).toBe(120)
    expect(onN1).toHaveBeenCalledTimes(1)
    expect(board.scene.cursor).toBeGreaterThan(0)
  })

  it('applies another writer’s op on the poll, and a reopened board shows the same records', async () => {
    const first = await openBoardScene(boardId)
    const second = await openBoardScene(boardId)
    second.scene.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 300 } }])
    await second.saves.idle()
    await pollBoardScene(first)
    expect(first.scene.get('n1')?.fields.x).toBe(300)
    const reopened = await openBoardScene(boardId)
    expect(reopened.scene.get('n1')?.fields.x).toBe(300)
  })

  it('undoes our batch in the core, so a fresh open sees the inverse', async () => {
    const board = await openBoardScene(boardId)
    board.scene.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 120 } }])
    await board.saves.idle()
    await pollBoardScene(board)
    expect(board.scene.undo()).toBe(true)
    await board.saves.idle()
    await pollBoardScene(board)
    expect((await openBoardScene(boardId)).scene.get('n1')?.fields.x).toBe(0)
  })

  it('takes content doc changes from the same poll', async () => {
    const board = await openBoardScene(boardId)
    const content = A.from<ContentDoc>({ kind: scalar('postit'), text: 'Gift wrap options' })
    const poll = vi.spyOn(await import('../core'), 'pollBoardChanges')
    poll.mockResolvedValueOnce({ cursor: 99, docs: [{ docId: 'c-note', changes: toBase64(A.save(content)) }], ops: [] })
    await pollBoardScene(board)
    expect(board.replicas.snapshot().contents.get('c-note')?.text).toBe('Gift wrap options')
    expect(board.scene.cursor).toBe(99)
    poll.mockRestore()
  })

  it('writes raw batches through core.ts and returns the seq range', async () => {
    const result = await writeBoardOps(boardId, 'raw-1', [{ recordId: 'n1', recordType: 'node', set: { y: 40 } }])
    expect(result.seqLast).toBeGreaterThanOrEqual(result.seqFirst)
  })
})
