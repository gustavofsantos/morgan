// Binding between a doc's Automerge block map and a ProseMirror state. The editor never owns the data:
//   local transaction -> Automerge change (`dispatchLocal`), Automerge change -> remote transaction (`remoteTransaction`).
//
// A local transaction that only edits text inside one block becomes `splice`s at the same offsets (the
// keystroke path: cost grows with the block, not the doc). Anything else (split, merge, type change, move,
// delete, paste) is reconciled by block id against the final ProseMirror doc: new blocks get an order key
// between their neighbours, moved blocks get a new `order` only, missing blocks are archived, reappearing
// ones (undo) are unarchived. A move writes only `order`, so a peer's concurrent edit inside it is kept.
import * as A from '@automerge/automerge/slim'
import type { Node } from 'prosemirror-model'
import { Plugin, type EditorState, type Transaction } from 'prosemirror-state'
import { ReplaceStep } from 'prosemirror-transform'
import { keyBetween } from '../board/fractional'
import { readString, scalar, type ContentDoc } from '../board/model'
import { uuidv7 } from '../board/uuid'
import { readBlocks, type AttrValue, type Block, type BlockType } from './blocks'
import { isListKind, schema } from './schema'

export type DocIO = {
  read: () => ContentDoc
  /** Applies one Automerge change to the doc. */
  write: (change: (draft: ContentDoc) => void) => void
}

/** Marks a transaction that came from Automerge, so it is never written back. */
const REMOTE = 'morgan-remote'

// ---------- Automerge -> ProseMirror ----------

function blockToNode(block: Block): Node {
  const text = block.text ? [schema.text(block.text)] : []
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
    case 'table':
      return schema.nodes.table.create({ id })
    case 'paragraph':
      return schema.nodes.paragraph.create({ id }, text)
  }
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
  const edits = textEdits(local, am)
  if (edits) io.write((draft) => applyTextEdits(draft, edits))
  else io.write((draft) => reconcile(draft, am, next.doc))
  return next
}

type TextEdit = { blockId: string; index: number; remove: number; insert: string }

/** The transactions as splices, or null if any step is not a text edit inside one block (or the doc disagrees). */
function textEdits(transactions: readonly Transaction[], am: ContentDoc): TextEdit[] | null {
  const lengths = new Map<string, number>()
  const edits: TextEdit[] = []
  for (const tr of transactions) {
    for (const [i, step] of tr.steps.entries()) {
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
      lengths.set(blockId, known - (step.to - step.from) + text.length)
    }
  }
  return edits
}

function amTextLength(am: ContentDoc, blockId: string): number | undefined {
  const text = (am.blocks?.[blockId] as { text?: unknown; archived_at?: unknown } | undefined)?.text
  return typeof text === 'string' ? text.length : undefined
}

function applyTextEdits(draft: ContentDoc, edits: readonly TextEdit[]) {
  for (const { blockId, index, remove, insert } of edits) A.splice(draft, ['blocks', blockId, 'text'], index, remove, insert)
}

type RawBlock = { order?: unknown; type?: unknown; text?: string; attrs?: Record<string, unknown>; archived_at?: unknown }

function attrsOf(node: Node): Record<string, AttrValue> {
  switch (node.type.name) {
    case 'heading':
      return { level: node.attrs.level as number }
    case 'list_item':
      return node.attrs.list === 'check' ? { list: 'check', checked: node.attrs.checked as boolean } : { list: node.attrs.list as string }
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
    const type = node.type.name as BlockType
    const attrs = attrsOf(node)
    const text = node.textContent
    let entry = blocks[id]
    if (!entry) {
      blocks[id] = { order: scalar(orders.get(id) ?? ''), type: scalar(type), ...(type === 'table' ? {} : { text }), ...(Object.keys(attrs).length ? { attrs: toRawAttrs(attrs) } : {}) }
      continue
    }
    entry = blocks[id]
    if (entry.archived_at != null) delete entry.archived_at
    const order = orders.get(id)
    if (order !== undefined) entry.order = scalar(order)
    if (readString(entry.type) !== type) entry.type = scalar(type)
    const known = visible.get(id)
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
  }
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

