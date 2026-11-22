// Read side of a doc's body. Mirrors crates/morgan-core/src/blocks.rs: keep the block types, skip rules
// and sort order in sync with it. `order`, `type` and string attrs are scalar strings (use `scalar()`
// to write them); `text` is collaborative Text.
import * as A from '@automerge/automerge/slim'
import { isOrderKey } from '../board/fractional'
import { readString, type ContentDoc } from '../board/content'

export const BLOCK_TYPES = ['paragraph', 'heading', 'list_item', 'code', 'quote', 'callout', 'question', 'decision', 'agent_note', 'table'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]
export type AttrValue = string | number | boolean

export type Block = {
  id: string
  order: string
  type: BlockType
  /** Stored type for unknown blocks, which render as paragraphs while remaining unchanged in storage. */
  rawType: string
  attrs: Record<string, AttrValue>
  /** Empty for tables. */
  text: string
  marks: A.Mark[]
}

const isBlockType = (value: unknown): value is BlockType => (BLOCK_TYPES as readonly unknown[]).includes(value)

function readAttrs(raw: unknown): Record<string, AttrValue> {
  const attrs: Record<string, AttrValue> = {}
  if (typeof raw !== 'object' || raw === null) return attrs
  for (const [key, value] of Object.entries(raw)) {
    const text = readString(value)
    if (text !== undefined) attrs[key] = text
    else if (typeof value === 'number' || typeof value === 'boolean') attrs[key] = value
  }
  return attrs
}

/** Active blocks in document order. Archived, malformed and unknown-type blocks are skipped, not fatal. */
export function readBlocks(doc: ContentDoc | undefined, includeMarks = true): Block[] {
  const blocks: Block[] = []
  for (const [id, raw] of Object.entries(doc?.blocks ?? {})) {
    if (typeof raw !== 'object' || raw === null) continue
    const entry = raw as { order?: unknown; type?: unknown; text?: unknown; attrs?: unknown; archived_at?: unknown }
    if (entry.archived_at != null) continue
    const order = readString(entry.order)
    const rawType = readString(entry.type)
    if (order === undefined || !isOrderKey(order) || rawType === undefined) continue
    const type: BlockType = isBlockType(rawType) ? rawType : 'paragraph'
    const text = typeof entry.text === 'string' ? entry.text : ''
    const marks = includeMarks && text && doc ? A.marks(doc, ['blocks', id, 'text']) : []
    blocks.push({ id, order, type, rawType, attrs: readAttrs(entry.attrs), text, marks })
  }
  return blocks.toSorted((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
}

const PREVIEW_PREFIX: Partial<Record<BlockType, (block: Block) => string>> = {
  list_item: (block) => (block.attrs.list === 'check' ? (block.attrs.checked === true ? '☑ ' : '☐ ') : block.attrs.list === 'ordered' ? '– ' : '• '),
  quote: () => '“ ',
}

/** One line per block for the minimized node: the first `max` blocks that have text. Tables show as a label. */
export function previewLines(doc: ContentDoc | undefined, max = 3): string[] {
  const lines: string[] = []
  for (const block of readBlocks(doc, false)) {
    const text = block.type === 'table' ? 'Table' : block.text.trim()
    if (!text) continue
    lines.push((PREVIEW_PREFIX[block.type]?.(block) ?? '') + text)
    if (lines.length === max) break
  }
  return lines
}
