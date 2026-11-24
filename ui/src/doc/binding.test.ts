import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { splitBlock, joinBackward } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { EditorState, NodeSelection, TextSelection, type Transaction } from 'prosemirror-state'
import { beforeAll, describe, expect, it } from 'vitest'
import { keyBetween } from '../board/fractional'
import { readString, scalar, type ContentDoc } from '../board/content'
import { addThread, readThreads } from '../board/threads'
import { blockIds, diffText, dispatchLocal, remoteTransaction, toPMDoc, type DocIO } from './binding'
import { readBlocks, type AttrValue, type BlockType } from './blocks'
import { moveBlock } from './blockMove'
import { schema } from './schema'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

type Seed = { id: string; type?: BlockType; text?: string; attrs?: Record<string, AttrValue>; extra?: Record<string, unknown> }

function docOf(seeds: Seed[]): A.Doc<ContentDoc> {
  let previous: string | null = null
  const blocks: Record<string, unknown> = {}
  for (const seed of seeds) {
    const order = keyBetween(previous, null) as string
    previous = order
    const attrs = seed.attrs && Object.fromEntries(Object.entries(seed.attrs).map(([k, v]) => [k, typeof v === 'string' ? scalar(v) : v]))
    blocks[seed.id] = { order: scalar(order), type: scalar(seed.type ?? 'paragraph'), ...(seed.type === 'table' ? {} : { text: seed.text ?? '' }), ...(attrs ? { attrs } : {}), ...seed.extra }
  }
  return A.from<ContentDoc>({ kind: scalar('doc'), title: 'Doc', blocks, tag_ids: [] })
}

/** A headless peer: an Automerge replica plus a ProseMirror state bound to it, the way the editor machine wires them. */
class Peer {
  am: A.Doc<ContentDoc>
  state: EditorState
  changes = 0
  private io: DocIO

  constructor(am: A.Doc<ContentDoc>) {
    this.am = am
    this.io = {
      read: () => this.am,
      write: (fn) => {
        this.am = A.change(this.am, fn)
        this.changes++
      },
    }
    this.state = EditorState.create({ doc: toPMDoc(am), plugins: [blockIds, history()] })
  }

  fork(): Peer {
    return new Peer(A.clone(this.am))
  }

  dispatch(tr: Transaction) {
    this.state = dispatchLocal(this.state, tr, this.io)
  }

  /** Merges another peer's changes and applies them like the editor does. */
  receive(other: Peer) {
    this.am = A.merge(this.am, other.am)
    this.sync()
  }

  /** Applies whatever changed in Automerge outside the editor (an MCP write or a poll). */
  sync() {
    const tr = remoteTransaction(this.state, this.am)
    if (tr) this.dispatch(tr)
  }

  /** Position `offset` characters into block `index`. */
  pos(index: number, offset = 0): number {
    let at = 0
    for (let i = 0; i < index; i++) at += this.state.doc.child(i).nodeSize
    return at + 1 + offset
  }

  type(index: number, offset: number, text: string) {
    this.dispatch(this.state.tr.insertText(text, this.pos(index, offset)))
  }

  put(index: number, offset: number) {
    this.dispatch(this.state.tr.setSelection(TextSelection.create(this.state.doc, this.pos(index, offset))))
  }

  get blocks() {
    return readBlocks(this.am)
  }

  get texts() {
    return this.blocks.map((block) => block.text)
  }

  get ids() {
    return this.blocks.map((block) => block.id)
  }
}

/** The editor and the Automerge doc show the same thing. */
const expectInSync = (peer: Peer) => expect(peer.state.doc.toJSON()).toEqual(toPMDoc(peer.am).toJSON())

const three = () => new Peer(docOf([{ id: 'a', text: 'plate' }, { id: 'b', text: 'mugs' }, { id: 'c', text: 'bowls' }]))

describe('toPMDoc', () => {
  it('maps block types and attrs, clamps heading levels, and shows an empty doc as one empty paragraph', () => {
    const doc = docOf([
      { id: 'h', type: 'heading', text: 'T', attrs: { level: 9 } },
      { id: 'l', type: 'list_item', text: 'x', attrs: { list: 'check', checked: true } },
      { id: 'q', type: 'quote', text: 'q' },
      { id: 'c', type: 'code', text: 'c' },
      { id: 't', type: 'table' },
    ])
    const pm = toPMDoc(doc)
    expect(pm.children.map((node) => node.type.name)).toEqual(['heading', 'list_item', 'quote', 'code', 'table'])
    expect(pm.child(0).attrs).toMatchObject({ id: 'h', level: 3 })
    expect(pm.child(1).attrs).toMatchObject({ list: 'check', checked: true })
    const empty = toPMDoc(docOf([]))
    expect(empty.childCount).toBe(1)
    expect(empty.child(0).attrs.id).toBeNull()
  })

  it('renders Automerge inline marks without changing block text', () => {
    const doc = A.change(docOf([{ id: 'p', text: 'bold and link' }]), (draft) => {
      A.mark(draft, ['blocks', 'p', 'text'], { start: 0, end: 4, expand: 'none' }, 'bold', true)
      A.mark(draft, ['blocks', 'p', 'text'], { start: 9, end: 13, expand: 'none' }, 'link', 'https://example.com')
    })
    const paragraph = toPMDoc(doc).firstChild!
    expect(paragraph.textContent).toBe('bold and link')
    expect(paragraph.child(0).marks.map((mark) => mark.type.name)).toEqual(['bold'])
    expect(paragraph.child(2).marks[0].attrs.href).toBe('https://example.com')
  })

  it('does not render executable link protocols from peer-written marks', () => {
    const doc = A.change(docOf([{ id: 'p', text: 'link' }]), (draft) => {
      A.mark(draft, ['blocks', 'p', 'text'], { start: 0, end: 4, expand: 'none' }, 'link', 'javascript:alert(1)')
    })
    expect(toPMDoc(doc).firstChild?.firstChild?.marks).toEqual([])
  })

  it('loads Morgan custom blocks and their author/status attributes', () => {
    const doc = docOf([
      { id: 'c', type: 'callout', text: 'Heads up' },
      { id: 'q', type: 'question', text: 'Why?' },
      { id: 'd', type: 'decision', text: 'Go live', attrs: { status: 'accepted' } },
      { id: 'a', type: 'agent_note', text: 'Reviewed', attrs: { author: 'Morgan' } },
    ])
    const pm = toPMDoc(doc)
    expect(pm.children.map((node) => node.type.name)).toEqual(['callout', 'question', 'decision', 'agent_note'])
    expect(pm.child(2).attrs.status).toBe('accepted')
    expect(pm.child(3).attrs.author).toBe('Morgan')
  })

  it('creates a table block with an empty row map', () => {
    const peer = new Peer(docOf([]))
    const table = schema.nodes.table.create({ id: 'table-id' })
    peer.dispatch(peer.state.tr.replaceWith(0, peer.state.doc.content.size, table))
    expect(peer.am.blocks!['table-id']).toMatchObject({ rows: {} })
  })
})

describe('inline marks', () => {
  it('writes formatting ranges as Automerge marks and leaves text untouched', () => {
    const peer = new Peer(docOf([{ id: 'a', text: 'hello' }]))
    const before = A.getHeads(peer.am)
    peer.dispatch(peer.state.tr.addMark(peer.pos(0, 1), peer.pos(0, 4), schema.marks.bold.create()))
    expect(peer.texts).toEqual(['hello'])
    expect(A.marks(peer.am, ['blocks', 'a', 'text'])).toMatchObject([{ name: 'bold', value: true, start: 1, end: 4 }])
    expect(A.diff(peer.am, before, A.getHeads(peer.am)).every((patch) => patch.action === 'mark')).toBe(true)
    expectInSync(peer)
  })

  it('preserves marked runs when a paragraph splits into two blocks', () => {
    const peer = new Peer(docOf([{ id: 'a', text: 'hello' }]))
    peer.dispatch(peer.state.tr.addMark(peer.pos(0, 0), peer.pos(0, 5), schema.marks.bold.create()))
    peer.put(0, 3)
    splitBlock(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.texts).toEqual(['hel', 'lo'])
    expect(peer.state.doc.child(0).firstChild?.marks.map((mark) => mark.type.name)).toEqual(['bold'])
    expect(peer.state.doc.child(1).firstChild?.marks.map((mark) => mark.type.name)).toEqual(['bold'])
    expectInSync(peer)
  })

  it('converges a mark and a concurrent text insertion', () => {
    const left = new Peer(docOf([{ id: 'a', text: 'hello' }]))
    const right = left.fork()
    left.dispatch(left.state.tr.addMark(left.pos(0, 0), left.pos(0, 5), schema.marks.italic.create()))
    right.type(0, 5, '!')
    left.receive(right)
    right.receive(left)
    expect(left.texts).toEqual(['hello!'])
    expect(right.texts).toEqual(['hello!'])
    expectInSync(left)
    expectInSync(right)
  })
})

describe('typing (the step path)', () => {
  it('writes one splice to the block text and nothing else', () => {
    const peer = three()
    const before = A.getHeads(peer.am)
    peer.type(1, 2, 'XY')
    expect(peer.texts).toEqual(['plate', 'muXYgs', 'bowls'])
    expect(peer.changes).toBe(1)
    const patches = A.diff(peer.am, before, A.getHeads(peer.am))
    expect(patches.length).toBeGreaterThan(0)
    expect(patches.every((patch) => patch.path.slice(0, 3).join('/') === 'blocks/b/text')).toBe(true)
    expectInSync(peer)
  })

  it('deletes and replaces ranges', () => {
    const peer = three()
    peer.dispatch(peer.state.tr.delete(peer.pos(0, 1), peer.pos(0, 3)))
    expect(peer.texts[0]).toBe('pte')
    peer.dispatch(peer.state.tr.replaceWith(peer.pos(2, 0), peer.pos(2, 5), schema.text('G')))
    expect(peer.texts[2]).toBe('G')
    expectInSync(peer)
  })

  it('counts an emoji as two units on both sides', () => {
    const peer = new Peer(docOf([{ id: 'a', text: '😀ab' }]))
    peer.type(0, 2, 'X')
    expect(peer.texts).toEqual(['😀Xab'])
    expectInSync(peer)
  })

  it('keeps ids, orders and types untouched when typing', () => {
    const peer = three()
    const before = peer.blocks
    peer.type(0, 5, '!')
    expect(peer.blocks.map(({ id, order, type }) => ({ id, order, type }))).toEqual(before.map(({ id, order, type }) => ({ id, order, type })))
  })

  it('places a concurrent insert next to a repeated character where the author meant it', () => {
    const a = new Peer(docOf([{ id: 'p', text: 'hello' }]))
    const b = a.fork()
    a.type(0, 3, 'l')
    b.type(0, 4, 'X')
    a.receive(b)
    b.receive(a)
    expect(a.texts).toEqual(['helllXo'])
    expect(b.texts).toEqual(['helllXo'])
    expectInSync(a)
    expectInSync(b)
  })

  it('falls back to reconcile when the doc disagrees with the editor', () => {
    const peer = three()
    peer.am = A.change(peer.am, (draft) => A.splice(draft, ['blocks', 'b', 'text'], 0, 0, 'Z'))
    peer.type(1, 0, 'Q')
    expect(peer.texts[1]).toBe('Qmugs')
  })
})

describe('structure (reconcile by id)', () => {
  it('moves a selected table and keeps the table selected at its new position', () => {
    const peer = new Peer(docOf([{ id: 'a', text: 'plate' }, { id: 't', type: 'table', extra: { rows: {} } }]))
    peer.dispatch(peer.state.tr.setSelection(NodeSelection.create(peer.state.doc, peer.pos(1) - 1)))
    expect(moveBlock(-1)(peer.state, (tr) => peer.dispatch(tr))).toBe(true)
    expect(peer.ids).toEqual(['t', 'a'])
    expect(peer.state.selection).toEqual(NodeSelection.create(peer.state.doc, 0))
    expect(moveBlock(-1)(peer.state, (tr) => peer.dispatch(tr))).toBe(false)
    expect(peer.am.blocks?.t).toMatchObject({ rows: {} })
  })

  it('split keeps the id on the first half and gives the second half a new id between its neighbours', () => {
    const peer = three()
    peer.put(1, 2)
    splitBlock(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.texts).toEqual(['plate', 'mu', 'gs', 'bowls'])
    const [a, first, second, c] = peer.blocks
    expect(first.id).toBe('b')
    expect(new Set(peer.ids).size).toBe(4)
    expect(second.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(a.order < first.order && first.order < second.order && second.order < c.order).toBe(true)
    expectInSync(peer)
  })

  it('merge keeps the first block id and archives the second', () => {
    const peer = three()
    peer.put(1, 0)
    joinBackward(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.texts).toEqual(['platemugs', 'bowls'])
    expect(peer.ids).toEqual(['a', 'c'])
    expect((peer.am.blocks!.b as { archived_at?: unknown }).archived_at).toBeTypeOf('number')
    expectInSync(peer)
  })

  it('stores the depth of a nested list item and drops it at the top level', () => {
    const peer = three()
    const at = peer.pos(1) - 1
    peer.dispatch(peer.state.tr.setNodeMarkup(at, schema.nodes.list_item, { id: 'b', list: 'bullet', indent: 2 }))
    expect(peer.blocks[1].attrs).toEqual({ list: 'bullet', indent: 2 })
    expect(toPMDoc(peer.am).child(1).attrs.indent).toBe(2)
    peer.dispatch(peer.state.tr.setNodeMarkup(at, schema.nodes.list_item, { id: 'b', list: 'bullet', indent: 0 }))
    expect(peer.blocks[1].attrs).toEqual({ list: 'bullet' })
    expectInSync(peer)
  })

  it('changes block type and attrs in place', () => {
    const peer = three()
    peer.dispatch(peer.state.tr.setNodeMarkup(peer.pos(1) - 1, schema.nodes.heading, { id: 'b', level: 2 }))
    expect(peer.blocks[1]).toMatchObject({ id: 'b', type: 'heading', attrs: { level: 2 }, text: 'mugs' })
    peer.dispatch(peer.state.tr.setNodeMarkup(peer.pos(1) - 1, schema.nodes.list_item, { id: 'b', list: 'check', checked: true }))
    expect(peer.blocks[1]).toMatchObject({ type: 'list_item', attrs: { list: 'check', checked: true } })
    peer.dispatch(peer.state.tr.setNodeMarkup(peer.pos(1) - 1, schema.nodes.paragraph, { id: 'b' }))
    expect(peer.blocks[1].attrs).toEqual({})
    expect((peer.am.blocks!.b as { attrs?: unknown }).attrs).toBeUndefined()
    expectInSync(peer)
  })

  it('preserves an agent note author while reconciling another block edit', () => {
    const peer = new Peer(docOf([
      { id: 'a', text: 'plate' },
      { id: 'n', type: 'agent_note', text: 'Reviewed', attrs: { author: 'Morgan' } },
    ]))
    peer.put(0, 2)
    splitBlock(peer.state, (tr) => peer.dispatch(tr))
    expect(readString((peer.am.blocks!.n as { attrs: { author: unknown } }).attrs.author)).toBe('Morgan')
  })

  it('writes only `order` when a block is moved inside the editor, and keeps a concurrent edit', () => {
    const left = three()
    const right = left.fork()
    const node = left.state.doc.child(0)
    const from = left.pos(0) - 1
    // Move block a to the end: delete it and insert the same node after c, in one transaction.
    left.dispatch(left.state.tr.delete(from, from + node.nodeSize).insert(left.state.doc.content.size - node.nodeSize, node))
    expect(left.ids).toEqual(['b', 'c', 'a'])
    expect(left.texts).toEqual(['mugs', 'bowls', 'plate'])
    const entry = left.am.blocks!.a as { text: string; archived_at?: unknown }
    expect(entry.archived_at).toBeUndefined()
    expect(entry.text).toBe('plate')

    const patches = A.diff(left.am, A.getHeads(right.am), A.getHeads(left.am))
    expect(patches.map((patch) => patch.path.join('/'))).toEqual(['blocks/a/order'])
  })

  it('a concurrent edit inside a block another peer moved survives', () => {
    const left = three()
    const right = left.fork()
    const node = left.state.doc.child(1)
    const from = left.pos(1) - 1
    left.dispatch(left.state.tr.delete(from, from + node.nodeSize).insert(left.state.doc.content.size - node.nodeSize, node))
    right.type(1, 2, 'X')
    left.receive(right)
    right.receive(left)
    for (const peer of [left, right]) {
      expect(peer.ids).toEqual(['a', 'c', 'b'])
      expect(peer.texts).toEqual(['plate', 'bowls', 'muXgs'])
      expectInSync(peer)
    }
  })

  it('re-ids a pasted copy so ids stay unique', () => {
    const peer = three()
    const copy = peer.state.doc.child(0)
    peer.dispatch(peer.state.tr.insert(peer.pos(2) - 1 + peer.state.doc.child(2).nodeSize, copy))
    expect(peer.texts).toEqual(['plate', 'mugs', 'bowls', 'plate'])
    expect(new Set(peer.ids).size).toBe(4)
    expect(peer.ids.slice(0, 3)).toEqual(['a', 'b', 'c'])
  })

  it('deleting a block archives it and undo brings it back with its id', () => {
    const peer = three()
    const from = peer.pos(1) - 1
    peer.dispatch(peer.state.tr.delete(from, from + peer.state.doc.child(1).nodeSize))
    expect(peer.ids).toEqual(['a', 'c'])
    undo(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.ids).toEqual(['a', 'b', 'c'])
    expect(peer.texts).toEqual(['plate', 'mugs', 'bowls'])
    expect((peer.am.blocks!.b as { archived_at?: unknown }).archived_at).toBeUndefined()
    redo(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.ids).toEqual(['a', 'c'])
    expectInSync(peer)
  })

  it('creates the first block of an empty doc on the first edit', () => {
    const peer = new Peer(docOf([]))
    peer.type(0, 0, 'hi')
    expect(peer.blocks).toMatchObject([{ type: 'paragraph', text: 'hi' }])
    expect(peer.ids[0]).toBe(peer.state.doc.child(0).attrs.id)
    expectInSync(peer)
  })

  it('leaves blocks of an unknown type and tables alone', () => {
    const doc = docOf([{ id: 'a', text: 'plate' }, { id: 't', type: 'table' }, { id: 'f', text: 'future', attrs: { source: 'peer' }, extra: { type: scalar('diagram') } }, { id: 'c', text: 'bowls' }])
    const peer = new Peer(doc)
    expect(peer.ids).toEqual(['a', 't', 'f', 'c'])
    peer.put(0, 2)
    splitBlock(peer.state, (tr) => peer.dispatch(tr))
    expect(peer.am.blocks!.f).toMatchObject({ text: 'future' })
    expect(readString((peer.am.blocks!.f as { type: unknown }).type)).toBe('diagram')
    expect(readString(((peer.am.blocks!.f as { attrs: { source: unknown } }).attrs.source))).toBe('peer')
    expect((peer.am.blocks!.f as { archived_at?: unknown }).archived_at).toBeUndefined()
    expect(peer.ids).toContain('t')
    expect(peer.ids).toContain('f')
    expect(readString((peer.am.blocks!.t as { type: unknown }).type)).toBe('table')
  })
})

describe('remote changes', () => {
  it('moves only the selected block order and undoes the move with the peer edit and comment intact', () => {
    const left = three()
    left.am = A.change(left.am, (draft) => {
      A.mark(draft, ['blocks', 'b', 'text'], { start: 0, end: 2, expand: 'none' }, 'bold', true)
      addThread(draft, { document: 'doc', block: 'b', quote: 'mu' }, { label: 'Text', location: 'Doc', excerpt: 'mu' }, 'Check price')
    })
    left.sync()
    const right = left.fork()
    left.put(1, 2)
    left.type(1, 2, 'L')
    const before = A.getHeads(left.am)
    expect(moveBlock(1)(left.state, (tr) => left.dispatch(tr))).toBe(true)
    expect(left.ids).toEqual(['a', 'c', 'b'])
    expect(A.diff(left.am, before, A.getHeads(left.am)).map((patch) => patch.path)).toEqual([['blocks', 'b', 'order']])

    right.type(1, 0, 'R')
    left.receive(right)
    right.receive(left)
    expect(right.ids).toEqual(['a', 'c', 'b'])
    expect(right.texts).toEqual(['plate', 'bowls', 'RmuLgs'])
    const marks = left.blocks[2].marks
    expect(undo(left.state, (tr) => left.dispatch(tr))).toBe(true)
    expect(left.ids).toEqual(['a', 'b', 'c'])
    expect(left.texts).toEqual(['plate', 'RmuLgs', 'bowls'])
    expect(left.blocks[1].marks).toEqual(marks)
    expect(readThreads(left.am)).toMatchObject([{ anchor: { block: 'b', quote: 'mu' }, targetMissing: false }])
    expectInSync(left)

    expect(redo(left.state, (tr) => left.dispatch(tr))).toBe(true)
    expect(left.ids).toEqual(['a', 'c', 'b'])
    expect(undo(left.state, (tr) => left.dispatch(tr))).toBe(true)
    expect(undo(left.state, (tr) => left.dispatch(tr))).toBe(true)
    expect(left.texts).toEqual(['plate', 'Rmugs', 'bowls'])
    expectInSync(left)
  })

  it('shows a peer’s typing and moves the local cursor with it', () => {
    const left = three()
    const right = left.fork()
    left.put(1, 3)
    right.type(1, 0, 'ZZ')
    left.receive(right)
    expect(left.texts[1]).toBe('ZZmugs')
    expect(left.state.selection.from).toBe(left.pos(1, 5))
    expectInSync(left)
  })

  it('leaves the cursor alone for an edit in another block', () => {
    const left = three()
    const right = left.fork()
    left.put(2, 2)
    const before = left.state.selection.from
    right.type(0, 0, 'ZZ')
    left.receive(right)
    expect(left.state.selection.from).toBe(before + 2)
    expect(left.state.doc.child(2).textContent).toBe('bowls')
  })

  it('applies an insert, an archive and a reorder written outside the editor', () => {
    const peer = three()
    peer.am = A.change(peer.am, (draft) => {
      draft.blocks!.z = { order: scalar(keyBetween(peer.blocks[0].order, peer.blocks[1].order) as string), type: scalar('quote'), text: 'new' }
      ;(draft.blocks!.c as { archived_at?: number }).archived_at = 1
    })
    peer.sync()
    expect(peer.ids).toEqual(['a', 'z', 'b'])
    expect(peer.state.doc.child(1).type.name).toBe('quote')
    expectInSync(peer)
    expect(peer.changes).toBe(0)
  })

  it('never writes a remote transaction back', () => {
    const left = three()
    const right = left.fork()
    right.type(0, 0, 'Q')
    const before = A.getHeads(left.am)
    left.receive(right)
    expect(A.getHeads(left.am)).not.toEqual(before)
    expect(left.changes).toBe(0)
  })

  it('keeps remote edits out of undo: undo reverts the local edit only', () => {
    const left = three()
    const right = left.fork()
    left.type(1, 4, '!')
    right.type(2, 0, 'Z')
    left.receive(right)
    expect(left.texts).toEqual(['plate', 'mugs!', 'Zbowls'])
    undo(left.state, (tr) => left.dispatch(tr))
    expect(left.texts).toEqual(['plate', 'mugs', 'Zbowls'])
    expectInSync(left)
  })
})

describe('diffText', () => {
  it('finds the smallest splice', () => {
    expect(diffText('hello', 'helllo')).toEqual({ index: 4, remove: 0, insert: 'l' })
    expect(diffText('abc', 'abc')).toEqual({ index: 3, remove: 0, insert: '' })
    expect(diffText('abcd', 'ad')).toEqual({ index: 1, remove: 2, insert: '' })
  })

  it('never cuts a surrogate pair', () => {
    const { index, remove, insert } = diffText('a😀b', 'a😁b')
    expect(index).toBe(1)
    expect(remove).toBe(2)
    expect(insert).toBe('😁')
  })
})
