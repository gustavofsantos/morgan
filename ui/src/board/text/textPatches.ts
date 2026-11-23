// Board text edits as record patches (#157). A text item's box is its laid-out text: setting its
// words, size or alignment, or resizing it, measures the layout again and writes the box with them,
// so the spatial index, hit-testing and agents' reads see where the text really is.
import type { Patch, SceneRecord } from '../scene/types'
import { alignOf, blocksOf, MAX_TEXT_SIZE, MIN_TEXT_SIZE, sizeOf, type Align, type TextBlock } from './blocks'
import { textLayout } from './measure'

type Box = { x: number; y: number; w: number; h: number }

/** A new text item at a point: empty, wrapping at `width` when one was dragged out. */
export type TextPlacement = { id: string; at: { x: number; y: number }; width: number | null; z: string; createdAt: number }

/** What a text edit sets: its words, and its size or alignment when those change. */
export type TextContent = { blocks?: readonly TextBlock[] | undefined; size?: number | undefined; align?: Align | undefined }

type Laid = { blocks: readonly TextBlock[]; size: number; align: Align; wrap: boolean; w: number }

/** The box the text needs: its natural width (or its set width when it wraps) and its lines' height. */
export function measuredBox(text: Laid): { w: number; h: number } {
  const layout = textLayout(text, text.wrap ? text.w : null)
  return { w: text.wrap ? text.w : layout.width, h: layout.height }
}

export function textPlacementPatch({ id, at, width, z, createdAt }: TextPlacement): Patch {
  const blocks: TextBlock[] = [{ type: 'paragraph', runs: [] }]
  const size = sizeOf(undefined)
  const box = measuredBox({ blocks, size, align: 'left', wrap: width !== null, w: width ?? 1 })
  const set: Record<string, unknown> = { blocks, x: at.x, y: at.y, w: box.w, h: box.h, z, created_at: createdAt }
  if (width !== null) set.wrap = true
  return { recordId: id, recordType: 'text', set }
}

function laidOf(record: SceneRecord): Laid {
  const f = record.fields
  return { blocks: blocksOf(f.blocks), size: sizeOf(f.size), align: alignOf(f.align), wrap: f.wrap === true, w: typeof f.w === 'number' ? f.w : 1 }
}

/** Only the fields that change, or nothing. */
function changes(record: SceneRecord, set: Record<string, unknown>): Patch | undefined {
  const changed = Object.fromEntries(Object.entries(set).filter(([field, value]) => JSON.stringify(record.fields[field]) !== JSON.stringify(value)))
  return Object.keys(changed).length === 0 ? undefined : { recordId: record.id, recordType: 'text', set: changed }
}

/** Sets a text item's words, size or alignment, with the box they need. */
export function textContentPatch(record: SceneRecord | undefined, content: TextContent): Patch | undefined {
  if (record?.type !== 'text') return undefined
  const before = laidOf(record)
  const next: Laid = { ...before, blocks: content.blocks ?? before.blocks, size: content.size ?? before.size, align: content.align ?? before.align }
  const set: Record<string, unknown> = { ...measuredBox(next), blocks: next.blocks }
  if (next.size !== before.size) set.size = next.size
  if (next.align !== before.align) set.align = next.align
  return changes(record, set)
}

/**
 * A resize of a text item to `box`. When the box keeps the item's ratio the text scales: its font size
 * follows the width (Shift on a handle, or a selection scaled with Shift). Otherwise the width is set
 * and the text wraps there; its height is always its lines'.
 */
export function textResizePatch(record: SceneRecord | undefined, box: Box): Patch | undefined {
  if (record?.type !== 'text') return undefined
  const before = laidOf(record)
  const h = typeof record.fields.h === 'number' ? record.fields.h : box.h
  const scale = box.w !== before.w && Math.abs(box.w / box.h - before.w / h) < 0.01 ? box.w / before.w : 1
  if (scale !== 1) {
    const size = Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, Math.round(before.size * scale * 10) / 10))
    const next = { ...before, size, w: before.wrap ? box.w : before.w }
    return changes(record, { x: box.x, y: box.y, size, ...measuredBox(next) })
  }
  const next = { ...before, wrap: true, w: Math.max(box.w, before.size) }
  return changes(record, { x: box.x, y: box.y, wrap: true, ...measuredBox(next) })
}
