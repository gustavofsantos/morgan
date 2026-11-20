import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it } from 'vitest'
import { fromBase64, toBase64 } from './base64'
import type { BoardDoc, ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

function loaded() {
  const contentId = uuidv7()
  const content = A.from<ContentDoc>({ kind: 'postit', text: 'hello' })
  const board = A.from<BoardDoc>({
    meta: { title: 'B' },
    nodes: { n1: { kind: 'postit', content_id: contentId, x: 0, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a0' } },
    connections: {},
  })
  return { replicas: new BoardReplicas({ id: uuidv7(), doc: board, contents: new Map([[contentId, content]]) }), contentId }
}

const moveTo = (x: number) => (doc: BoardDoc) => {
  doc.nodes.n1.x = x
}

describe('board replicas', () => {
  it('has nothing pending right after load', () => {
    expect(loaded().replicas.pending()).toEqual([])
  })

  it('shows a change at once and sends only the new changes', () => {
    const { replicas } = loaded()
    const before = replicas.snapshot()
    replicas.changeBoard(moveTo(40))
    expect(replicas.snapshot()).not.toBe(before)
    expect(replicas.snapshot().doc.nodes.n1.x).toBe(40)

    const pending = replicas.pending()
    expect(pending.map((p) => p.docId)).toEqual([before.id])
    // The core's copy (the snapshot as loaded) plus the bytes reaches the UI's state.
    const core = A.loadIncremental(A.clone(before.doc), pending[0].bytes)
    expect(core.nodes.n1.x).toBe(40)
  })

  it('keeps unacknowledged changes for the next send, and drops acknowledged ones', () => {
    const { replicas } = loaded()
    replicas.changeBoard(moveTo(1))
    const failed = replicas.pending()
    replicas.changeBoard(moveTo(2))
    const retry = replicas.pending()
    expect(retry[0].bytes.length).toBeGreaterThan(failed[0].bytes.length)

    replicas.ack(failed)
    const after = replicas.pending()
    expect(after).toHaveLength(1)
    expect(after[0].bytes.length).toBeLessThan(retry[0].bytes.length)
    replicas.ack(after)
    expect(replicas.pending()).toEqual([])
  })

  it('sends a new content doc whole, before the board change that points at it', () => {
    const { replicas } = loaded()
    const id = replicas.createContent({ kind: 'postit', text: 'new' })
    replicas.changeBoard((doc) => {
      doc.nodes.n2 = { kind: 'postit', content_id: id, x: 0, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a1' }
    })
    const pending = replicas.pending()
    expect(pending.map((p) => p.docId)).toEqual([id, replicas.snapshot().id])
    expect(A.load<ContentDoc>(pending[0].bytes)).toMatchObject({ kind: 'postit' })
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('notifies subscribers on change', () => {
    const { replicas, contentId } = loaded()
    let calls = 0
    replicas.subscribe(() => calls++)
    replicas.changeContent(contentId, (doc) => {
      if (doc.kind === 'postit') doc.text = 'edited'
    })
    expect(calls).toBe(1)
  })

  it('round-trips large blobs through base64', () => {
    const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
  })
})
