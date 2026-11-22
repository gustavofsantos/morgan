// Binding between a doc's Automerge block map and a ProseMirror state. The editor never owns the data:
//   local transaction -> Automerge change (`dispatchLocal`), Automerge change -> remote transaction (`remoteTransaction`).
//
// A local transaction that only edits text inside one block becomes `splice`s at the same offsets (the
// keystroke path: cost grows with the block, not the doc). Anything else (split, merge, type change, move,
// delete, paste) is reconciled by block id against the final ProseMirror doc: new blocks get an order key
// between their neighbours, moved blocks get a new `order` only, missing blocks are archived, reappearing
// ones (undo) are unarchived. A move writes only `order`, so a peer's concurrent edit inside it is kept.
import * as A from '@automerge/automerge/slim'
import { closeHistory } from 'prosemirror-history'
import type { Node } from 'prosemirror-model'
import { Plugin, type EditorState, type Transaction } from 'prosemirror-state'
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from 'prosemirror-transform'
import { keyBetween } from '../board/fractional'
import { readString, scalar, type ContentDoc } from '../board/content'
import { uuidv7 } from '../board/uuid'
import { BlockMoveStep } from './blockMove'
import { readBlocks, type AttrValue, type Block, type BlockType } from './blocks'
import { isListKind, safeLinkHref, schema } from './schema'

export type DocIO = {
  read: () => ContentDoc
  /** Applies one Automerge change to the doc. */
  write: (change: (draft: ContentDoc) => void) => void
}

/** Marks a transaction that came from Automerge, so it is never written back. */
const REMOTE = 'morgan-remote'

// ---------- Automerge -> ProseMirror ----------

function blockToNode(block: Block): Node {
  const text = markedText(block)
  const id = block.id
  switch (block.type) {
    case 'heading': {
      const level = typeof block.attrs.level === 'number' ? Math.min(3, Math.max(1, Math.round(block.attrs.level))) : 1
      return schema.nodes.heading.create({ id, level }, text)
    }
    case 'list_item': {
      const list = isListKind(block.attrs.list) ? block.attrs.list : 'bullet'
      return schema.nodes.list_item.create({ id, list, checked: block.attrs.checked === true }, text)
    }
    case 'code':
      return schema.nodes.code.create({ id }, text)
    case 'quote':
      return schema.nodes.quote.create({ id }, text)
    case 'callout':
      return schema.nodes.callout.create({ id }, text)
    case 'question':
      return schema.nodes.question.create({ id }, text)
    case 'decision':
      return schema.nodes.decision.create({ id, status: block.attrs.status === 'accepted' ? 'accepted' : 'proposed' }, text)
    case 'agent_note':
      return schema.nodes.agent_note.create({ id, author: typeof block.attrs.author === 'string' ? block.attrs.author : 'You' }, text)
    case 'table':
      return schema.nodes.table.create({ id })
    case 'paragraph':
      return schema.nodes.paragraph.create({
        id,
        rawType: block.rawType === 'paragraph' ? null : block.rawType,
        rawAttrs: block.rawType === 'paragraph' ? null : block.attrs,
      }, text)
  }
}

/** Builds PM text runs from the Automerge ranges without changing the underlying text. */
function markedText(block: Block): Node[] {
  if (!block.text) return []
  const boundaries = new Set([0, block.text.length])
  for (const mark of block.marks) {
    boundaries.add(Math.max(0, Math.min(block.text.length, mark.start)))
    boundaries.add(Math.max(0, Math.min(block.text.length, mark.end)))
  }
  const points = [...boundaries].toSorted((a, b) => a - b)
  const nodes: Node[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i]
    const end = points[i + 1]
    if (start === end) continue
    const marks = block.marks.flatMap((mark) => {
      if (mark.start > start || mark.end < end) return []
      if ((mark.name === 'bold' || mark.name === 'italic' || mark.name === 'code') && mark.value === true) return [schema.marks[mark.name === 'code' ? 'inline_code' : mark.name].create()]
      if (mark.name === 'link' && safeLinkHref(mark.value)) return [schema.marks.link.create({ href: mark.value })]
      return []
    })
    nodes.push(schema.text(block.text.slice(start, end), marks))
  }
  return nodes
}

/** The ProseMirror doc for a doc body; an empty body shows one empty paragraph that has no block yet. */
export function toPMDoc(doc: ContentDoc | undefined): Node {
  const nodes = readBlocks(doc).map(blockToNode)
  return schema.node('doc', null, nodes.length > 0 ? nodes : [schema.nodes.paragraph.create()])
}

/** A transaction that brings `state` to the Automerge doc's content, keeping the cursor and the undo history. */
export function remoteTransaction(state: EditorState, doc: ContentDoc | undefined): Transaction | null {
  const target = toPMDoc(doc)
  if (target.eq(state.doc)) return null
  const start = state.doc.content.findDiffStart(target.content)
  const end = state.doc.content.findDiffEnd(target.content)
  if (start === null || end === null) return null
  let { a: endA, b: endB } = end
  const overlap = start - Math.min(endA, endB)
  if (overlap > 0) {
    endA += overlap
    endB += overlap
  }
  return state.tr.replace(start, endA, target.slice(start, endB)).setMeta(REMOTE, true).setMeta('addToHistory', false)
}

// ---------- ProseMirror -> Automerge ----------

/** Gives every block a unique id: fills missing ones and re-ids the later copy of a duplicate (split, paste). */
export const blockIds = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some((tr) => tr.docChanged)) return null
    const seen = new Set<string>()
    let tr: Transaction | null = null
    state.doc.forEach((node, offset) => {
      const id = node.attrs.id as string | null
      if (id && !seen.has(id)) {
        seen.add(id)
        return
      }
      const fresh = uuidv7()
      seen.add(fresh)
      tr ??= state.tr
      tr.setNodeMarkup(offset, undefined, { ...node.attrs, id: fresh })
    })
    return tr
  },
})

/** Applies `tr` to `state`; the resulting local changes are written to the Automerge doc. */
export function dispatchLocal(state: EditorState, tr: Transaction, io: DocIO): EditorState {
  const { state: next, transactions } = state.applyTransaction(tr)
  const local = transactions.filter((t) => t.docChanged && !t.getMeta(REMOTE))
  if (local.length === 0) return next
  const am = io.read()
  const [step] = local[0].steps
  if (local.length === 1 && local[0].steps.length === 1 && step instanceof BlockMoveStep) {
    if (next.doc.eq(state.doc)) return next
    const blocks = readBlocks(am, false)
    if (!blocks.some(({ id }) => id === step.id)) return state
    const others = blocks.filter(({ id }) => id !== step.id)
    const anchor = step.after === null ? -1 : others.findIndex(({ id }) => id === step.after)
    if (step.after !== null && anchor < 0) return state
    const order = keyBetween(others[anchor]?.order ?? null, others[anchor + 1]?.order ?? null)
    if (order === undefined) return state
    io.write((draft) => {
      const entry = draft.blocks?.[step.id] as RawBlock
      entry.order = scalar(order)
    })
    return next.apply(closeHistory(next.tr))
  }
  const edits = editorEdits(local, am)
  if (edits) io.write((draft) => applyEditorEdits(draft, edits))
  else io.write((draft) => reconcile(draft, am, next.doc))
  return next
}

type TextEdit = { blockId: string; index: number; remove: number; insert: string }
type MarkEdit = { blockId: string; start: number; end: number; name: string; value?: string | boolean; remove?: boolean }
type EditorEdits = { text: TextEdit[]; marks: MarkEdit[] }

/** Captures text and mark steps as range edits, or null when reconciliation is needed. */
function editorEdits(transactions: readonly Transaction[], am: ContentDoc): EditorEdits | null {
  const lengths = new Map<string, number>()
  const edits: TextEdit[] = []
  const markEdits: MarkEdit[] = []
  for (const tr of transactions) {
    for (const [i, step] of tr.steps.entries()) {
      if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
        const from = tr.docs[i].resolve(step.from)
        const to = tr.docs[i].resolve(step.to)
        if (!from.parent.isTextblock || !from.sameParent(to)) return null
        const blockId = from.parent.attrs.id as string | null
        const mark = step.mark
        const name = mark.type === schema.marks.inline_code ? 'code' : mark.type.name
        const value = mark.type === schema.marks.link ? mark.attrs.href : true
        if (!blockId || !['bold', 'italic', 'code', 'link'].includes(name)) return null
        markEdits.push({ blockId, start: from.parentOffset, end: to.parentOffset, name, value, ...(step instanceof RemoveMarkStep ? { remove: true } : {}) })
        continue
      }
      if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return null
      const insert = step.slice.content
      if (!insert.content.every((node) => node.isText)) return null
      const $from = tr.docs[i].resolve(step.from)
      if (!$from.parent.isTextblock || !$from.sameParent(tr.docs[i].resolve(step.to))) return null
      const blockId = $from.parent.attrs.id as string | null
      if (!blockId || $from.parent.type === schema.nodes.table) return null
      const known = lengths.get(blockId) ?? amTextLength(am, blockId)
      if (known !== $from.parent.content.size) return null
      const text = insert.textBetween(0, insert.size)
      edits.push({ blockId, index: $from.parentOffset, remove: step.to - step.from, insert: text })
      let offset = $from.parentOffset
      insert.forEach((node) => {
        for (const mark of node.marks) {
          const name = mark.type === schema.marks.inline_code ? 'code' : mark.type.name
          if (!['bold', 'italic', 'code', 'link'].includes(name)) continue
          markEdits.push({ blockId, start: offset, end: offset + (node.text?.length ?? 0), name, value: mark.type === schema.marks.link ? mark.attrs.href : true })
        }
        offset += node.nodeSize
      })
      lengths.set(blockId, known - (step.to - step.from) + text.length)
    }
  }
  return { text: edits, marks: markEdits }
}

function amTextLength(am: ContentDoc, blockId: string): number | undefined {
  const text = (am.blocks?.[blockId] as { text?: unknown; archived_at?: unknown } | undefined)?.text
  return typeof text === 'string' ? text.length : undefined
}

function applyEditorEdits(draft: ContentDoc, edits: EditorEdits) {
  for (const { blockId, index, remove, insert } of edits.text) A.splice(draft, ['blocks', blockId, 'text'], index, remove, insert)
  for (const { blockId, start, end, name, value, remove } of edits.marks) {
    if (remove) A.unmark(draft, ['blocks', blockId, 'text'], { start, end, expand: 'none' }, name)
    else if (value !== undefined) A.mark(draft, ['blocks', blockId, 'text'], { start, end, expand: 'none' }, name, value)
  }
}

type RawBlock = { order?: unknown; type?: unknown; text?: string; attrs?: Record<string, unknown>; archived_at?: unknown }

function attrsOf(node: Node): Record<string, AttrValue> {
  switch (node.type.name) {
    case 'paragraph':
      return typeof node.attrs.rawType === 'string' && node.attrs.rawAttrs ? node.attrs.rawAttrs as Record<string, AttrValue> : {}
    case 'heading':
      return { level: node.attrs.level as number }
    case 'list_item':
      return node.attrs.list === 'check' ? { list: 'check', checked: node.attrs.checked as boolean } : { list: node.attrs.list as string }
    case 'decision':
      return { status: node.attrs.status as string }
    case 'agent_note':
      return { author: node.attrs.author as string }
    default:
      return {}
  }
}

const sameAttrs = (a: Record<string, AttrValue>, b: Record<string, AttrValue>) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

const toRawAttrs = (attrs: Record<string, AttrValue>) =>
  Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, typeof value === 'string' ? scalar(value) : value]))

/** Brings the Automerge block map to the ProseMirror doc, touching only what differs. */
function reconcile(draft: ContentDoc, am: ContentDoc, pm: Node) {
  const visible = new Map(readBlocks(am).map((block) => [block.id, block]))
  const wanted: Node[] = []
  pm.forEach((node) => {
    if (node.attrs.id) wanted.push(node)
  })
  const wantedIds = new Set(wanted.map((node) => node.attrs.id as string))
  draft.blocks ??= {}
  const blocks = draft.blocks as Record<string, RawBlock>

  const now = Date.now()
  for (const id of visible.keys()) if (!wantedIds.has(id)) blocks[id].archived_at = now

  const orders = planOrders([...visible.values()], wanted.map((node) => node.attrs.id as string))
  for (const node of wanted) {
    const id = node.attrs.id as string
    const type = node.type === schema.nodes.paragraph && typeof node.attrs.rawType === 'string' ? node.attrs.rawType : node.type.name as BlockType
    const attrs = attrsOf(node)
    const text = node.textContent
    let entry = blocks[id]
    if (!entry) {
      blocks[id] = { order: scalar(orders.get(id) ?? ''), type: scalar(type), ...(type === 'table' ? { rows: {} } : { text }), ...(Object.keys(attrs).length ? { attrs: toRawAttrs(attrs) } : {}) }
      if (type !== 'table') writeNodeMarks(draft, id, node)
      continue
    }
    entry = blocks[id]
    if (entry.archived_at != null) delete entry.archived_at
    const order = orders.get(id)
    if (order !== undefined) entry.order = scalar(order)
    if (readString(entry.type) !== type) entry.type = scalar(type)
    const known = visible.get(id)
    if (type === 'agent_note' && typeof known?.attrs.author === 'string') attrs.author = known.attrs.author
    // A revived block (undo) is not in `visible`: rewrite its attrs rather than trust the old ones.
    if (!known || !sameAttrs(known.attrs, attrs)) {
      if (Object.keys(attrs).length) entry.attrs = toRawAttrs(attrs)
      else delete entry.attrs
    }
    if (type === 'table') continue
    const current = typeof entry.text === 'string' ? entry.text : undefined
    if (current === undefined) entry.text = text
    else if (current !== text) {
      const { index, remove, insert } = diffText(current, text)
      A.splice(draft, ['blocks', id, 'text'], index, remove, insert)
    }
    writeNodeMarks(draft, id, node)
  }
}

/** Structural edits use reconciliation, so restore marks carried by inserted or joined PM text runs. */
function writeNodeMarks(draft: ContentDoc, blockId: string, node: Node) {
  let offset = 0
  node.forEach((child) => {
    if (child.isText) {
      for (const mark of child.marks) {
        const name = mark.type === schema.marks.inline_code ? 'code' : mark.type.name
        if (!['bold', 'italic', 'code', 'link'].includes(name)) continue
        const value = mark.type === schema.marks.link ? mark.attrs.href : true
        A.mark(draft, ['blocks', blockId, 'text'], { start: offset, end: offset + child.nodeSize, expand: 'none' }, name, value)
      }
      offset += child.nodeSize
    }
  })
}

/** New `order` keys for the blocks that need one: new, revived and moved ones. Blocks on the longest increasing run keep theirs. */
function planOrders(visible: readonly Block[], finalIds: readonly string[]): Map<string, string> {
  const current = new Map(visible.map((block) => [block.id, block.order]))
  const keys = finalIds.map((id) => current.get(id) ?? null)
  const kept = longestIncreasing(keys)
  const nextKept: (string | null)[] = Array.from({ length: finalIds.length }, () => null)
  let upper: string | null = null
  for (let i = finalIds.length - 1; i >= 0; i--) {
    nextKept[i] = upper
    if (kept.has(i)) upper = keys[i]
  }
  const result = new Map<string, string>()
  let previous: string | null = null
  for (const [i, id] of finalIds.entries()) {
    if (kept.has(i)) {
      previous = keys[i]
      continue
    }
    const key = keyBetween(previous, nextKept[i])
    if (key === undefined) throw new Error(`cannot place block ${id}: order keys ${previous} and ${nextKept[i]} leave no room`)
    result.set(id, key)
    previous = key
  }
  return result
}

/** Indexes of a longest strictly increasing run of the non-null keys. */
function longestIncreasing(keys: readonly (string | null)[]): Set<number> {
  const tails: number[] = []
  const parent: number[] = []
  for (const [i, key] of keys.entries()) {
    if (key === null) continue
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((keys[tails[mid]] as string) < key) lo = mid + 1
      else hi = mid
    }
    parent[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  }
  const kept = new Set<number>()
  for (let at = tails.length > 0 ? tails[tails.length - 1] : -1; at >= 0; at = parent[at]) kept.add(at)
  return kept
}

/** Smallest splice that turns `before` into `after`, never cutting a surrogate pair in half. */
export function diffText(before: string, after: string): { index: number; remove: number; insert: string } {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--
  return { index: start, remove: before.length - start - end, insert: after.slice(start, after.length - end) }
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

