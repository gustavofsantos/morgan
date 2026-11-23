import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  archive, createConnection, createNode, createPointerNode, followNotes, labelConnection, updateConnector, moveNodes, placeContents, promotePostit,
  nudgeNodes, resizeNode, resizeNodes, restore, toggleNodeMode,
} from './boardEdits'
import { contentKind, scalar, type ContentDoc } from './content'
import type { OpenBoard } from './openBoard'
import { resetFakeCore } from '../stories/fakeTransport'
import { testBoard } from '../test/openBoard'

// Board writes go to the in-memory fake core, as in Storybook.
vi.mock('../transport', async () => await import('../stories/fakeTransport'))
vi.mock('./automerge', () => import('../test/automergeMock'))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
beforeEach(() => resetFakeCore())

/** The sample shop's board with one post-it (node `n1`, "Ask Priya…"). */
function loaded() {
  const contentId = 'c-note'
  const content = A.from<ContentDoc>({ kind: scalar('postit'), text: 'Ask Priya about gift notes' })
  const board = testBoard({
    title: 'Summer sale launch',
    records: { n1: noteRecord(contentId, 'a0') },
    contents: new Map([[contentId, content]]),
  })
  return { board, contentId }
}

const noteRecord = (contentId: string, z: string) => ({ type: 'node', kind: 'postit', content_id: contentId, x: 0, y: 0, w: 180, h: 150, mode: 'minimized', z })
const node = (board: OpenBoard, id: string) => board.view.getSnapshot().node(id)
const nodes = (board: OpenBoard) => board.view.getSnapshot().nodes
const edges = (board: OpenBoard) => board.view.getSnapshot().edges
const reopen = (board: OpenBoard) =>
  testBoard({ id: board.id, records: Object.fromEntries(board.scene.records().map((record) => [record.id, { ...record.fields }])) })

describe('node sizes and modes', () => {
  it('toggles the default sizes and remembers each mode’s custom dimensions across reopen', () => {
    const { board } = loaded()
    const id = createNode(board, 'doc', { x: 10, y: 20 })
    expect(node(board, id)).toMatchObject({ mode: 'minimized', w: 290, h: 230 })
    toggleNodeMode(board, id)
    expect(node(board, id)).toMatchObject({ mode: 'expanded', w: 760, h: 600 })

    const changed = vi.fn()
    board.scene.subscribe(id, changed)
    resizeNode(board, id, { mode: 'expanded', box: { w: 701, h: 510 } })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(node(board, id)).toMatchObject({ mode: 'expanded', w: 701, h: 510 })

    toggleNodeMode(board, id)
    resizeNode(board, id, { mode: 'minimized', box: { w: 260, h: 200 } })
    const reopened = reopen(board)
    toggleNodeMode(reopened, id)
    expect(node(reopened, id)).toMatchObject({ mode: 'expanded', w: 701, h: 510 })
    toggleNodeMode(reopened, id)
    expect(node(reopened, id)).toMatchObject({ mode: 'minimized', w: 260, h: 200 })
  })

  it('keeps the current mode if the gesture was started in a mode that a peer switched away from', () => {
    const { board } = loaded()
    toggleNodeMode(board, 'n1')
    expect(node(board, 'n1')).toMatchObject({ mode: 'expanded', w: 360, h: 300 })
    resizeNode(board, 'n1', { mode: 'minimized', box: { w: 250, h: 200 } })
    expect(node(board, 'n1')).toMatchObject({ mode: 'expanded', w: 360, h: 300 })
    toggleNodeMode(board, 'n1')
    expect(node(board, 'n1')).toMatchObject({ mode: 'minimized', w: 250, h: 200 })
  })

  it('moves the node when a top or left handle resizes it, in one undo step', () => {
    const { board } = loaded()
    const id = createNode(board, 'doc', { x: 10, y: 20 })
    resizeNode(board, id, { mode: 'minimized', box: { x: -20, y: 20, w: 320, h: 230 } })
    expect(node(board, id)).toMatchObject({ x: -20, y: 20, w: 320, h: 230 })
    board.scene.undo()
    expect(node(board, id)).toMatchObject({ x: 10, y: 20, w: 290, h: 230 })
  })

  it('resizes the selection’s items in one batch; a session there only moves (#158)', () => {
    const { board } = loaded()
    const doc = createNode(board, 'doc', { x: 300, y: 0 })
    const session = createPointerNode(board, { kind: 'session', id: 's-maya' }, { x: 0, y: 300 })
    const orb = node(board, session)!
    resizeNodes(board, [
      { id: 'n1', mode: 'minimized', box: { x: 0, y: 0, w: 360, h: 300 } },
      { id: doc, mode: 'minimized', box: { x: 600, y: 0, w: 580, h: 460 } },
      { id: session, mode: orb.mode, box: { x: 40, y: 640, w: orb.w, h: orb.h } },
    ])
    expect(node(board, 'n1')).toMatchObject({ w: 360, h: 300 })
    expect(node(board, doc)).toMatchObject({ x: 600, w: 580, h: 460 })
    expect(node(board, session)).toMatchObject({ x: 40, y: 640, w: orb.w, h: orb.h })
    expect(board.scene.get(session)?.fields[`${orb.mode}_size`]).toBeUndefined()
    board.scene.undo()
    expect(node(board, 'n1')).toMatchObject({ w: 180, h: 150 })
    expect(node(board, doc)).toMatchObject({ x: 300, w: 290 })
    expect(node(board, session)).toMatchObject({ x: 0, y: 300 })
  })

  it('undoes a quick run of nudges as one step', () => {
    const { board } = loaded()
    for (let step = 0; step < 3; step++) nudgeNodes(board, ['n1'], { x: 10, y: 0 })
    expect(node(board, 'n1')).toMatchObject({ x: 30 })
    board.scene.undo()
    expect(node(board, 'n1')).toMatchObject({ x: 0 })
    expect(board.scene.canUndo()).toBe(false)
  })

  it('ignores a resize or a toggle of something that is not a node', () => {
    const { board } = loaded()
    const before = board.scene.records()
    resizeNode(board, board.id, { mode: 'minimized', box: { w: 1, h: 1 } })
    toggleNodeMode(board, 'missing')
    expect(board.scene.records()).toEqual(before)
    expect(board.scene.canUndo()).toBe(false)
  })
})

describe('creating', () => {
  it('creates a document node and its content in one batch, stacked on top, content saved first', async () => {
    const { board } = loaded()
    const changed = vi.fn()
    board.scene.subscribeAll(changed)
    const id = createNode(board, 'doc', { x: 42, y: -18 })
    const created = node(board, id)!
    expect(changed).toHaveBeenCalledTimes(1)
    expect(created).toMatchObject({ x: 42, y: -18, w: 290, h: 230, mode: 'minimized' })
    expect(created.z > 'a0').toBe(true)
    expect(board.scene.get(id)?.fields.created_at).toBe(board.replicas.snapshot().contents.get(created.contentId)?.created_at)
    expect(board.replicas.snapshot().contents.get(created.contentId)?.title).toBe('')
    expect(board.replicas.pending().map((change) => change.docId)).toEqual([created.contentId])
    await board.saves.idle()
    expect(board.replicas.pending()).toEqual([])
  })

  it('places many contents in one batch with increasing order keys', () => {
    const { board } = loaded()
    const ids = placeContents(board, [{ kind: 'doc', x: 0, y: 0 }, { kind: 'postit', x: 300, y: 0 }])
    expect(nodes(board).map((item) => item.id)).toEqual(['n1', ...ids])
    expect(board.scene.canUndo()).toBe(true)
    board.scene.undo()
    expect(nodes(board).map((item) => item.id)).toEqual(['n1'])
  })

  it('connects two nodes, labels the connection and clears the label', () => {
    const { board } = loaded()
    const doc = createNode(board, 'doc', { x: 0, y: 0 })
    expect(createConnection(board, { from: 'n1', to: 'n1' })).toBeUndefined()
    expect(createConnection(board, { from: 'n1', to: 'missing' })).toBeUndefined()
    const id = createConnection(board, { from: 'n1', to: doc })!
    labelConnection(board, id, 'feeds')
    expect(edges(board)).toMatchObject([{ id, from: 'n1', to: doc, label: 'feeds', routing: 'straight', arrows: { from: 'none', to: 'none' } }])
    labelConnection(board, id, '')
    expect(board.scene.get(id)?.fields.label).toBeUndefined()
    labelConnection(board, 'n1', 'not a connector')
    expect(board.scene.get('n1')?.fields.label).toBeUndefined()
  })

  it('connects an item side to a free point with an arrow, then rebinds, bends and slides the label (#156)', () => {
    const { board } = loaded()
    const doc = createNode(board, 'doc', { x: 400, y: 0 })
    const id = createConnection(board, { from: { id: 'n1', anchor: 'right' }, to: { x: 300, y: 40 } }, { to: 'arrow' })!
    expect(board.scene.get(id)?.fields).toMatchObject({ from: { id: 'n1', anchor: 'right' }, to: { x: 300, y: 40 }, arrows: { to: 'arrow' } })
    expect(edges(board)).toMatchObject([{ id, from: 'n1', to: null, arrows: { to: 'arrow' } }])
    updateConnector(board, id, { to: { id: doc, anchor: 'left' }, bend: 12, label_at: 0.25 })
    expect(edges(board)).toMatchObject([{ id, from: 'n1', to: doc, bend: 12, labelAt: 0.25, ends: { to: { id: doc, anchor: 'left' } } }])
    board.scene.undo()
    expect(edges(board)).toMatchObject([{ to: null, bend: 0, labelAt: 0.5 }])
    updateConnector(board, 'n1', { bend: 3 })
    expect(board.scene.get('n1')?.fields.bend).toBeUndefined()
    expect(createConnection(board, { from: { x: 0, y: 0 }, to: { id: 'missing' } })).toBeUndefined()
  })

  it('moves the selected nodes in one batch and skips ids that are gone', () => {
    const { board } = loaded()
    const doc = createNode(board, 'doc', { x: 300, y: 0 })
    const changed = vi.fn()
    board.scene.subscribeAll(changed)
    moveNodes(board, ['n1', doc, 'missing'], { x: 10, y: 5 })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(node(board, 'n1')).toMatchObject({ x: 10, y: 5 })
    expect(node(board, doc)).toMatchObject({ x: 310, y: 5 })
  })
})

describe('removing and restoring', () => {
  it('deleting a note archives its node, connections and content, and restore puts back exactly that', () => {
    const { board, contentId } = loaded()
    const doc = createNode(board, 'doc', { x: 0, y: 0 })
    createConnection(board, { from: 'n1', to: doc })
    const noteArchived = () => board.replicas.snapshot().contents.get(contentId)?.archived_at

    const removal = archive(board, ['n1'], [])
    expect(removal).toEqual({ nodes: ['n1'], connections: [], notes: [contentId] })
    expect(nodes(board).map((item) => item.id)).toEqual([doc])
    expect(edges(board)).toEqual([])
    expect(noteArchived()).toBeTypeOf('number')

    // Later edits do not stop the restore.
    toggleNodeMode(board, doc)
    restore(board, removal!)
    expect(nodes(board)).toHaveLength(2)
    expect(edges(board)).toHaveLength(1)
    expect(noteArchived()).toBeUndefined()
    expect(node(board, doc)?.mode).toBe('expanded')
  })

  it('removing a document leaves its content alone, and a note still shown by another node keeps its content', () => {
    const { board, contentId } = loaded()
    const doc = createNode(board, 'doc', { x: 0, y: 0 })
    const docContent = node(board, doc)?.contentId ?? ''
    expect(archive(board, [doc], [])).toEqual({ nodes: [doc], connections: [], notes: [] })
    expect(board.replicas.snapshot().contents.get(docContent)?.archived_at).toBeUndefined()

    board.scene.applyLocal([{ recordId: 'n2', recordType: 'node', set: noteRecord(contentId, 'a1') }])
    expect(archive(board, ['n1'], [])?.notes).toEqual([])
    expect(board.replicas.snapshot().contents.get(contentId)?.archived_at).toBeUndefined()
    expect(archive(board, ['n1'], [])).toBeNull()
    expect(archive(board, [], [])).toBeNull()
  })

  it('removes a connection alone', () => {
    const { board } = loaded()
    const doc = createNode(board, 'doc', { x: 0, y: 0 })
    const id = createConnection(board, { from: 'n1', to: doc })!
    expect(archive(board, [], [id])).toEqual({ nodes: [], connections: [id], notes: [] })
    expect(edges(board)).toEqual([])
  })

  it('makes a note’s content follow its node through undo and redo', () => {
    const { board, contentId } = loaded()
    const touched = new Set<string>()
    archive(board, ['n1'], [])
    board.scene.subscribeAll((ids) => ids.forEach((id) => touched.add(id)))
    board.scene.undo()
    followNotes(board, touched)
    expect(board.replicas.isArchived(contentId)).toBe(false)
    board.scene.redo()
    followNotes(board, touched)
    expect(board.replicas.isArchived(contentId)).toBe(true)
  })
})

it('promotes a post-it in place for every same-board placement and keeps tags and connections', () => {
  const { board, contentId } = loaded()
  board.replicas.changeContent(contentId, (content) => {
    A.updateText(content, ['text'], 'Heading\nBody\ncontinued')
    content.tag_ids = ['tag-1']
  })
  board.scene.applyLocal([
    { recordId: 'n2', recordType: 'node', set: noteRecord(contentId, 'a1') },
    { recordId: 'edge', recordType: 'connector', set: { from: { id: 'n1' }, to: { id: 'n2' }, label: 'related' } },
  ])
  promotePostit(board, contentId)
  const content = board.replicas.snapshot().contents.get(contentId)!
  expect(contentKind(content)).toBe('doc')
  expect(content.title).toBe('Heading')
  expect(content.text).toBeUndefined()
  expect(content.tag_ids).toEqual(['tag-1'])
  expect(content.threads).toEqual({})
  expect(Object.values(content.blocks ?? {})).toMatchObject([{ type: scalar('paragraph'), text: 'Heading\nBody\ncontinued' }])
  expect(nodes(board).map((item) => item.kind)).toEqual(['doc', 'doc'])
  expect(edges(board)).toMatchObject([{ label: 'related' }])
  expect(board.scene.get('n1')?.fields.content_id).toBe(contentId)
  // A document is not promoted again.
  const records = board.scene.records()
  promotePostit(board, contentId)
  expect(board.scene.records()).toEqual(records)
})

describe('session nodes', () => {
  it('places a session without a content doc, and a size toggle leaves it alone', () => {
    const { board } = loaded()
    const contents = board.replicas.snapshot().contents.size
    const id = createPointerNode(board, { kind: 'session', id: 'session-1' }, { x: 30, y: 40 })
    expect(node(board, id)).toMatchObject({ kind: 'session', contentId: 'session-1', x: 30, y: 40, w: 148, h: 136, mode: 'minimized' })
    expect(board.replicas.snapshot().contents.size).toBe(contents)
    toggleNodeMode(board, id)
    expect(node(board, id)).toMatchObject({ mode: 'minimized', w: 148, h: 136 })
    expect(board.replicas.pending()).toEqual([])
  })

  it('removes a session node and restores it, leaving no content to archive', () => {
    const { board } = loaded()
    const id = createPointerNode(board, { kind: 'session', id: 'session-1' }, { x: 0, y: 0 })
    const removal = archive(board, [id], [])
    expect(removal).toMatchObject({ nodes: [id], notes: [] })
    expect(node(board, id)).toBeUndefined()
    restore(board, removal!)
    expect(node(board, id)?.kind).toBe('session')
  })
})

describe('shapes on the board (#155)', () => {
  /** Maya's launch board with a decision diamond for "Paid?". */
  function withShape() {
    const { board } = loaded()
    board.scene.applyLocal([{ recordId: 's1', recordType: 'shape', set: { x: 400, y: 0, w: 160, h: 120, z: 'a1', shape: 'diamond', text: 'Paid?' } }])
    return board
  }
  const shape = (board: OpenBoard) => board.scene.get('s1')?.fields

  it('moves and nudges a shape with the nodes, as one batch, and undoes it', () => {
    const board = withShape()
    moveNodes(board, ['n1', 's1'], { x: 30, y: 10 })
    expect(shape(board)).toMatchObject({ x: 430, y: 10 })
    expect(node(board, 'n1')).toMatchObject({ x: 30, y: 10 })
    for (let step = 0; step < 3; step++) nudgeNodes(board, ['s1'], { x: 1, y: 0 })
    expect(shape(board)?.x).toBe(433)
    board.scene.undo()
    expect(shape(board)?.x).toBe(430)
    board.scene.undo()
    expect(shape(board)).toMatchObject({ x: 400, y: 0 })
  })

  it('resizes a shape through its box, writing only the sides that changed', () => {
    const board = withShape()
    resizeNodes(board, [{ id: 's1', mode: 'minimized', box: { x: 380, y: 0, w: 200, h: 120 } }])
    expect(shape(board)).toMatchObject({ x: 380, y: 0, w: 200, h: 120 })
    const before = board.scene.records()
    resizeNodes(board, [{ id: 's1', mode: 'minimized', box: { x: 380, y: 0, w: 200, h: 120 } }])
    expect(board.scene.records()).toEqual(before)
  })

  it('removes a shape and restores it, without touching any content', () => {
    const board = withShape()
    const removal = archive(board, ['s1'], [])
    expect(removal).toEqual({ nodes: ['s1'], connections: [], notes: [] })
    expect(board.view.getSnapshot().shapes).toHaveLength(0)
    restore(board, removal!)
    expect(board.view.getSnapshot().shapes.map((item) => item.id)).toEqual(['s1'])
    expect(shape(board)?.text).toBe('Paid?')
  })

  it('scales a shape and a note together from the selection box', () => {
    const board = withShape()
    resizeNodes(board, [
      { id: 'n1', mode: 'minimized', box: { x: 0, y: 0, w: 360, h: 300 } },
      { id: 's1', mode: 'minimized', box: { x: 800, y: 0, w: 320, h: 240 } },
    ])
    expect(shape(board)).toMatchObject({ x: 800, w: 320, h: 240 })
    expect(node(board, 'n1')).toMatchObject({ w: 360, h: 300 })
    board.scene.undo()
    expect(shape(board)).toMatchObject({ x: 400, w: 160, h: 120 })
    expect(node(board, 'n1')).toMatchObject({ w: 180, h: 150 })
  })
})
