import * as A from '@automerge/automerge'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardDoc, ContentDoc } from './model'
import { ReplicaWriter } from './replicaWriter'

vi.mock('./automerge', async () => ({ A: await import('@automerge/automerge') }))

afterEach(() => vi.useRealTimers())

describe('ReplicaWriter', () => {
  it('updates locally and batches changes made while a save is in flight', async () => {
    vi.useFakeTimers()
    let finish!: () => void
    const send = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
      .mockResolvedValue(undefined)
    const notify = vi.fn()
    const doc = A.from<BoardDoc>({ meta: { title: 'Board' }, nodes: {}, connections: {} })
    const peer = A.load<BoardDoc>(A.save(doc))
    const writer = new ReplicaWriter({ id: 'board', doc, contents: new Map() }, send, notify)
    writer.changeBoard((draft) => { draft.meta.title = 'First' })
    writer.changeBoard((draft) => { draft.meta.title = 'Second' })
    expect(writer.board.doc.meta.title).toBe('Second')
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(1)
    const first = send.mock.calls[0][0][0]
    const applied = A.loadIncremental(peer, Uint8Array.from(atob(first.bytes), (c) => c.charCodeAt(0)))
    expect(applied.meta.title).toBe('Second')
    writer.changeBoard((draft) => { draft.meta.title = 'Third' })
    finish()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    const second = send.mock.calls[1][0][0]
    expect(A.loadIncremental(applied, Uint8Array.from(atob(second.bytes), (c) => c.charCodeAt(0))).meta.title).toBe('Third')
  })

  it('retains failed changes and sends new content with its board reference on retry', async () => {
    vi.useFakeTimers()
    const send = vi.fn().mockRejectedValueOnce('offline').mockResolvedValue(undefined)
    const notify = vi.fn()
    const doc = A.from<BoardDoc>({ meta: { title: 'Board' }, nodes: {}, connections: {} })
    const writer = new ReplicaWriter({ id: 'board', doc, contents: new Map() }, send, notify)
    writer.addContent('content', A.from<ContentDoc>({ kind: 'postit', text: 'Hello' }))
    writer.changeBoard((draft) => { draft.nodes.node = { content_id: 'content' } })
    await vi.advanceTimersByTimeAsync(100)
    expect(notify.mock.lastCall?.[1]).toContain('offline')
    writer.changeContent('content', (draft) => { if (draft.kind === 'postit') draft.text = 'Updated' })
    expect(writer.board.contents.get('content')).toMatchObject({ text: 'Updated' })
    await vi.advanceTimersByTimeAsync(500)
    expect(send).toHaveBeenCalledTimes(1)
    writer.retry()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    const batch = send.mock.calls[1][0]
    expect(batch.map((change: { id: string }) => change.id)).toEqual(['board', 'content'])
    expect(notify.mock.lastCall?.[1]).toBeNull()
  })

  it('flushes before closing and keeps the window open on failure', async () => {
    vi.useFakeTimers()
    const send = vi.fn().mockRejectedValueOnce('offline').mockResolvedValue(undefined)
    const doc = A.from<BoardDoc>({ meta: { title: 'Board' }, nodes: {}, connections: {} })
    const writer = new ReplicaWriter({ id: 'board', doc, contents: new Map() }, send, vi.fn())
    writer.changeBoard((draft) => { draft.meta.title = 'Unsaved' })
    expect(await writer.finish()).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    writer.retry()
    expect(await writer.finish()).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(200)
    expect(send).toHaveBeenCalledTimes(2)
  })
})
