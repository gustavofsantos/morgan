import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it } from 'vitest'
import { scalar, type ContentDoc } from '../content'
import { applyOp, firstOpen, itemBefore, neighbourAfter, todoItems, todoProgress, todoTitle, visibleItems, type TodoOp } from './items'

const NOW = 1_700_000_000_000

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

function launch(): A.Doc<ContentDoc> {
  return A.from<ContentDoc>({ kind: scalar('todo'), title: 'Launch checklist', items: {}, tag_ids: [] })
}

/** Applies ops in one change and returns the doc and the inverses. */
function run(doc: A.Doc<ContentDoc>, ...ops: TodoOp[]): { doc: A.Doc<ContentDoc>; inverses: (TodoOp | null)[] } {
  const inverses: (TodoOp | null)[] = []
  const next = A.change(doc, (draft) => {
    for (const op of ops) inverses.push(applyOp(draft, op))
  })
  return { doc: next, inverses }
}

const add = (id: string, text: string, after: string | null = null): TodoOp => ({ op: 'add', id, after, text })
const texts = (doc: A.Doc<ContentDoc>) => todoItems(doc).map((item) => item.text)

function threeItems() {
  return run(launch(), add('a', 'Photograph linen'), add('b', 'Write copy', 'a'), add('c', 'Ship', 'b')).doc
}

describe('todo items', () => {
  it('reads the title and the items in order, with progress', () => {
    const doc = threeItems()
    expect(todoTitle(doc)).toBe('Launch checklist')
    expect(texts(doc)).toEqual(['Photograph linen', 'Write copy', 'Ship'])
    expect(todoProgress(todoItems(doc))).toEqual({ done: 0, total: 3 })
  })

  it('adds an item after another, or first', () => {
    const doc = run(threeItems(), add('d', 'Call courier', 'a'), add('e', 'Plan', null)).doc
    expect(texts(doc)).toEqual(['Plan', 'Photograph linen', 'Call courier', 'Write copy', 'Ship'])
  })

  it('ticks with checked_at and unticks without it', () => {
    const ticked = run(threeItems(), { op: 'check', id: 'b', checked: true, at: NOW }).doc
    const item = todoItems(ticked).find((i) => i.id === 'b')
    expect(item).toMatchObject({ checked: true, checkedAt: NOW })
    expect(todoProgress(todoItems(ticked))).toEqual({ done: 1, total: 3 })
    const unticked = run(ticked, { op: 'check', id: 'b', checked: false, at: NOW }).doc
    expect(todoItems(unticked).find((i) => i.id === 'b')).toMatchObject({ checked: false, checkedAt: undefined })
  })

  it('removes by archiving and restores', () => {
    const removed = run(threeItems(), { op: 'remove', id: 'b', at: NOW })
    expect(texts(removed.doc)).toEqual(['Photograph linen', 'Ship'])
    expect(removed.doc.items?.['b']).toBeDefined()
    expect(texts(run(removed.doc, removed.inverses[0] as TodoOp).doc)).toEqual(['Photograph linen', 'Write copy', 'Ship'])
  })

  it('moves an item and the inverse moves it back', () => {
    const moved = run(threeItems(), { op: 'move', id: 'c', after: null })
    expect(texts(moved.doc)).toEqual(['Ship', 'Photograph linen', 'Write copy'])
    expect(texts(run(moved.doc, moved.inverses[0] as TodoOp).doc)).toEqual(['Photograph linen', 'Write copy', 'Ship'])
  })

  it('edits text through splices so a concurrent edit merges', () => {
    const base = threeItems()
    const mine = run(base, { op: 'text', id: 'a', text: 'Photograph the linen' }).doc
    const theirs = run(A.clone(base), { op: 'text', id: 'a', text: 'Photograph linen today' }).doc
    expect(texts(A.merge(mine, theirs))[0]).toBe('Photograph the linen today')
  })

  it('merges a tick, a move and a new item from two peers', () => {
    const base = threeItems()
    const me = run(base, { op: 'check', id: 'a', checked: true, at: NOW }).doc
    const peer = run(A.clone(base), { op: 'move', id: 'c', after: null }, add('d', 'Celebrate', 'c')).doc
    const merged = A.merge(me, peer)
    expect(texts(merged)).toEqual(['Ship', 'Celebrate', 'Photograph linen', 'Write copy'])
    expect(todoItems(merged).find((i) => i.id === 'a')?.checked).toBe(true)
  })

  it('an undone tick is skipped once a peer changed the item', () => {
    const base = threeItems()
    const first = run(A.clone(base), { op: 'check', id: 'a', checked: true, at: NOW })
    const undo = first.inverses[0] as TodoOp
    expect(undo).toMatchObject({ op: 'check', checked: false, expect: true })
    // Nobody touched it: the undo unticks.
    expect(run(A.clone(first.doc), undo).inverses[0]).not.toBeNull()
    // A peer already unticked it: nothing left to undo, and nothing overwritten.
    const unticked = run(A.clone(first.doc), { op: 'check', id: 'a', checked: false, at: NOW + 1 }).doc
    expect(run(unticked, undo).inverses[0]).toBeNull()
  })

  it('skips ops on an item that is gone', () => {
    const doc = run(threeItems(), { op: 'remove', id: 'a', at: NOW }).doc
    expect(run(doc, { op: 'check', id: 'a', checked: true, at: NOW }).inverses[0]).toBeNull()
    expect(run(doc, { op: 'move', id: 'a', after: null }).inverses[0]).toBeNull()
    expect(run(doc, { op: 'text', id: 'zzz', text: 'x' }).inverses[0]).toBeNull()
  })

  it('shows the first open items and can hide the ticked ones', () => {
    const doc = run(threeItems(), { op: 'check', id: 'a', checked: true, at: NOW }).doc
    const items = todoItems(doc)
    expect(firstOpen(items, 1).map((i) => i.id)).toEqual(['b'])
    expect(visibleItems(items, true).map((i) => i.id)).toEqual(['b', 'c'])
    expect(visibleItems(items, false)).toHaveLength(3)
  })

  it('finds neighbours for keyboard moves', () => {
    const items = todoItems(threeItems())
    expect(itemBefore(items, 'a')).toBeNull()
    expect(itemBefore(items, 'c')).toBe('b')
    expect(neighbourAfter(items, 'a', -1)).toBeUndefined()
    expect(neighbourAfter(items, 'b', -1)).toBeNull()
    expect(neighbourAfter(items, 'c', -1)).toBe('a')
    expect(neighbourAfter(items, 'a', 1)).toBe('b')
    expect(neighbourAfter(items, 'c', 1)).toBeUndefined()
  })

  it('reads nothing from a doc without items or with malformed ones', () => {
    expect(todoItems(undefined)).toEqual([])
    const odd = A.from<ContentDoc>({ kind: scalar('todo'), title: '', items: { x: 5, y: { text: 'no order' } } })
    expect(todoItems(odd)).toEqual([])
  })
})
