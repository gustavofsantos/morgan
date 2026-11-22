import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { fromBase64, toBase64 } from './base64'
import { contentKind, postitText, readConnections, readNode, readNodes, readString, scalar, type BoardDoc, type ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

it('toggles the default sizes and remembers each mode’s custom dimensions across reopen', () => {
  const { replicas } = loaded()
  const id = replicas.createNode('doc', 10, 20)
  const node = () => readNode(replicas.snapshot().doc, id)
  expect(node()).toMatchObject({ mode: 'minimized', w: 290, h: 230 })
  replicas.toggleNodeMode(id)
  expect(node()).toMatchObject({ mode: 'expanded', w: 760, h: 600 })

  const publishes = vi.fn()
  replicas.subscribe(publishes)
  replicas.resizeNode(id, 'expanded', { w: 701, h: 510 })
  expect(publishes).toHaveBeenCalledTimes(1)
  expect(node()).toMatchObject({ mode: 'expanded', w: 701, h: 510 })

  replicas.toggleNodeMode(id)
  replicas.resizeNode(id, 'minimized', { w: 260, h: 200 })
  const snapshot = replicas.snapshot()
  const reopened = new BoardReplicas({ ...snapshot, doc: A.load<BoardDoc>(A.save(snapshot.doc)) })
  const reopenedNode = () => readNode(reopened.snapshot().doc, id)
  reopened.toggleNodeMode(id)
  expect(reopenedNode()).toMatchObject({ mode: 'expanded', w: 701, h: 510 })
  reopened.toggleNodeMode(id)
  expect(reopenedNode()).toMatchObject({ mode: 'minimized', w: 260, h: 200 })
})

it('keeps the current mode if the gesture was started in a mode that a peer switched away from', () => {
  const { replicas } = loaded()
  replicas.toggleNodeMode('n1')
  expect(readNode(replicas.snapshot().doc, 'n1')).toMatchObject({ mode: 'expanded', w: 360, h: 300 })
  replicas.resizeNode('n1', 'minimized', { w: 250, h: 200 })
  expect(readNode(replicas.snapshot().doc, 'n1')).toMatchObject({ mode: 'expanded', w: 360, h: 300 })
  replicas.toggleNodeMode('n1')
  expect(readNode(replicas.snapshot().doc, 'n1')).toMatchObject({ mode: 'minimized', w: 250, h: 200 })
})

it('deleting a note archives its node, connections and content, and restore puts back exactly that', () => {
  const { replicas, contentId } = loaded()
  const doc = replicas.createNode('doc', 0, 0)
  replicas.createConnection('n1', doc)
  const visibleNodes = () => readNodes(replicas.snapshot().doc)
  const visibleEdges = () => readConnections(replicas.snapshot().doc, visibleNodes())
  const noteArchived = () => replicas.snapshot().contents.get(contentId)?.archived_at

  const removal = replicas.archive(['n1'], [])
  expect(removal).toEqual({ nodes: ['n1'], connections: [], notes: [contentId] })
  expect(visibleNodes().map((node) => node.id)).toEqual([doc])
  expect(visibleEdges()).toEqual([])
  expect(noteArchived()).toBeTypeOf('number')

  // Later edits do not stop the restore.
  replicas.toggleNodeMode(doc)
  replicas.restore(removal!)
  expect(visibleNodes()).toHaveLength(2)
  expect(visibleEdges()).toHaveLength(1)
  expect(noteArchived()).toBeUndefined()
  expect(readNode(replicas.snapshot().doc, doc)?.mode).toBe('expanded')
})

it('removing a document leaves its content alone, and a note still shown by another node keeps its content', () => {
  const { replicas, contentId } = loaded()
  const doc = replicas.createNode('doc', 0, 0)
  const docContent = readNode(replicas.snapshot().doc, doc)?.contentId ?? ''
  expect(replicas.archive([doc], [])).toEqual({ nodes: [doc], connections: [], notes: [] })
  expect(replicas.snapshot().contents.get(docContent)?.archived_at).toBeUndefined()

  replicas.changeBoard((draft) => {
    draft.nodes.n2 = nodeFields(contentId, 'a1')
  })
  expect(replicas.archive(['n1'], [])?.notes).toEqual([])
  expect(replicas.snapshot().contents.get(contentId)?.archived_at).toBeUndefined()
  expect(replicas.archive(['n1'], [])).toBeNull()
  const edgeOnly = replicas.archive([], [])
  expect(edgeOnly).toBeNull()
})

function loaded() {
  const contentId = uuidv7()
  const content = A.from<ContentDoc>({ kind: scalar('postit'), text: 'hello' })
  const board = A.from<BoardDoc>({
    meta: { title: scalar('B') },
    nodes: { n1: nodeFields(contentId, 'a0') },
    connections: {},
  })
  return { replicas: new BoardReplicas({ id: uuidv7(), doc: board, contents: new Map([[contentId, content]]) }), contentId }
}

function nodeFields(contentId: string, z: string) {
  return {
    kind: scalar('postit'),
    content_id: scalar(contentId),
    x: 0, y: 0, w: 180, h: 150,
    mode: scalar('minimized'),
    z: scalar(z),
  }
}

it('promotes a post-it in place for every same-board placement and keeps tags and connections', () => {
  const { replicas, contentId } = loaded()
  replicas.changeContent(contentId, (content) => {
    A.updateText(content, ['text'], 'Heading\nBody\ncontinued')
    content.tag_ids = ['tag-1']
  })
  replicas.changeBoard((doc) => {
    doc.nodes.n2 = nodeFields(contentId, 'a1')
    doc.connections.edge = { from_node: scalar('n1'), to_node: scalar('n2'), label: scalar('related') }
  })
  replicas.promotePostit(contentId)
  const snapshot = replicas.snapshot()
  const content = snapshot.contents.get(contentId)!
  expect(contentKind(content)).toBe('doc')
  expect(content.title).toBe('Heading')
  expect(content.text).toBeUndefined()
  expect(content.tag_ids).toEqual(['tag-1'])
  expect(content.threads).toEqual({})
  expect(Object.values(content.blocks ?? {})).toMatchObject([
    { type: scalar('paragraph'), text: 'Heading\nBody\ncontinued' },
  ])
  expect(readNodes(snapshot.doc).map((node) => node.kind)).toEqual(['doc', 'doc'])
  expect(readConnections(snapshot.doc, readNodes(snapshot.doc))).toMatchObject([{ label: 'related' }])
  expect(snapshot.doc.nodes.n1.content_id).toEqual(scalar(contentId))
  expect(replicas.pending().map((change) => change.docId)).toEqual([contentId, snapshot.id])
})

const moveTo = (x: number) => (doc: BoardDoc) => {
  doc.nodes.n1.x = x
}

describe('board replicas', () => {
  it('has nothing pending right after load', () => {
    expect(loaded().replicas.pending()).toEqual([])
  })

  it('creates a new doc with its blocks map and tag list, so peers never both create them lazily', () => {
    const { replicas } = loaded()
    const contentId = replicas.createContent('doc', 'Launch checklist')
    const doc = replicas.snapshot().contents.get(contentId)
    expect(doc?.blocks).toEqual({})
    expect(doc?.tag_ids).toEqual([])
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
    const id = replicas.createContent('postit', 'new')
    replicas.changeBoard((doc) => {
      doc.nodes.n2 = nodeFields(id, 'a1')
    })
    const pending = replicas.pending()
    expect(pending.map((p) => p.docId)).toEqual([id, replicas.snapshot().id])
    const sent = A.load<ContentDoc>(pending[0].bytes)
    expect(contentKind(sent)).toBe('postit')
    expect(A.isImmutableString(sent.kind)).toBe(true) // a scalar, which the core can read
    expect(postitText(sent)).toBe('new')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('notifies subscribers on change', () => {
    const { replicas, contentId } = loaded()
    let calls = 0
    replicas.subscribe(() => calls++)
    replicas.changeContent(contentId, (doc) => {
      doc.text = 'edited'
    })
    expect(calls).toBe(1)
  })

  it('keeps newer UI edits pending when a poll beats the save acknowledgement', () => {
    const { replicas } = loaded()
    const initial = replicas.snapshot()
    const peer = A.change(A.clone(initial.doc), (doc) => {
      doc.nodes.n1.y = 17
    })

    replicas.changeBoard(moveTo(40))
    const sent = replicas.pending()
    replicas.changeBoard(moveTo(50))
    const remote = { docId: initial.id, bytes: A.saveSince(peer, A.getHeads(initial.doc)) }
    replicas.receive([remote])
    replicas.ack(sent)

    const merged = replicas.snapshot()
    expect(merged.doc.nodes.n1).toMatchObject({ x: 50, y: 17 })
    const core = A.loadIncremental(peer, sent[0].bytes)
    const [remaining] = replicas.pending()
    expect(remaining.bytes).toEqual(A.saveSince(merged.doc, A.getHeads(core)))
    const reopened = A.loadIncremental(core, remaining.bytes)
    expect(reopened.nodes.n1).toMatchObject({ x: 50, y: 17 })

    replicas.ack([remaining])
    replicas.receive([remote])
    expect(replicas.pending()).toEqual([])
    expect(replicas.snapshot()).toBe(merged)
  })

  it('publishes newly referenced content and its board change together', () => {
    const { replicas } = loaded()
    const initial = replicas.snapshot()
    const contentId = uuidv7()
    const peerBoard = A.change(A.clone(initial.doc), (doc) => {
      doc.nodes.n2 = nodeFields(contentId, 'a1')
    })
    const peerContent = A.from<ContentDoc>({ kind: scalar('postit'), text: 'Gift wrap options' })
    const snapshot = vi.fn(replicas.snapshot)
    replicas.subscribe(snapshot)

    replicas.receive([
      { docId: contentId, bytes: A.save(peerContent) },
      { docId: initial.id, bytes: A.saveSince(peerBoard, A.getHeads(initial.doc)) },
    ])

    expect(snapshot).toHaveBeenCalledTimes(1)
    expect(snapshot.mock.results[0].value.doc.nodes.n2.content_id).toEqual(scalar(contentId))
    expect(postitText(replicas.snapshot().contents.get(contentId))).toBe('Gift wrap options')
    expect(replicas.pending()).toEqual([])

    replicas.changeContent(contentId, (content) => {
      A.splice(content, ['text'], 17, 0, '!')
    })
    expect(postitText(replicas.snapshot().contents.get(contentId))).toBe('Gift wrap options!')
    expect(replicas.pending().map((pending) => pending.docId)).toEqual([contentId])
  })

  it('round-trips large blobs through base64', () => {
    const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
  })
})

it('creates and registers a minimized document node in one optimistic publish', () => {
  const { replicas } = loaded()
  const snapshots: ReturnType<BoardReplicas['snapshot']>[] = []
  replicas.subscribe(() => snapshots.push(replicas.snapshot()))
  const id = replicas.createNode('doc', 42, -18)
  const snapshot = replicas.snapshot()
  const node = snapshot.doc.nodes[id]
  const contentId = readString(node.content_id)!
  expect(snapshots).toEqual([snapshot])
  expect(node).toMatchObject({ x: 42, y: -18, w: 290, h: 230 })
  expect(readString(node.z)! > 'a0').toBe(true)
  expect(node.created_at).toBe(snapshot.contents.get(contentId)?.created_at)
  expect(snapshot.contents.get(contentId)?.title).toBe('')
  expect(replicas.pending().map((change) => change.docId)).toEqual([contentId, snapshot.id])
})

it('merges a post-it textarea edit with a concurrent edit to the same text object', () => {
  const { replicas, contentId } = loaded()
  const peer = A.clone(replicas.snapshot().contents.get(contentId)!)
  replicas.updatePostit(contentId, 'hello from UI')
  const remote = A.change(peer, (doc) => A.splice(doc, ['text'], 0, 0, 'MCP says '))
  const [{ bytes }] = replicas.pending()
  const merged = A.loadIncremental(remote, bytes)
  expect(postitText(merged)).toBe('MCP says hello from UI')
})

describe('session nodes', () => {
  it('places a session without a content doc, and a size toggle leaves it alone', () => {
    const { replicas } = loaded()
    const contents = replicas.snapshot().contents.size
    const id = replicas.createSessionNode('session-1', 30, 40)
    const node = () => readNode(replicas.snapshot().doc, id)
    expect(node()).toMatchObject({ kind: 'session', contentId: 'session-1', x: 30, y: 40, w: 148, h: 136, mode: 'minimized' })
    expect(replicas.snapshot().contents.size).toBe(contents)
    replicas.toggleNodeMode(id)
    expect(node()).toMatchObject({ mode: 'minimized', w: 148, h: 136 })
    expect(replicas.pending().map((change) => change.docId)).toEqual([replicas.snapshot().id])
  })

  it('removes a session node and restores it, leaving no content to archive', () => {
    const { replicas } = loaded()
    const id = replicas.createSessionNode('session-1', 0, 0)
    const removal = replicas.archive([id], [])
    expect(removal).toMatchObject({ nodes: [id], notes: [] })
    expect(readNode(replicas.snapshot().doc, id)).toBeNull()
    replicas.restore(removal!)
    expect(readNode(replicas.snapshot().doc, id)?.kind).toBe('session')
  })
})
