// The board edits as scene store patches (docs/data-model.md, "Board op log", Contract): pure
// functions from what is on the board to the fields a batch sets. `null` unsets a field.
import { endField, type ConnectorEnd } from './connectors/spec'
import { componentOf } from './components/registry'
import { NODE_SIZES, nodeModeSize, type BoardNode, type NodeKind, type NodeMode, type NodeSize } from './model'
import type { Patch, SceneRecord } from './scene/types'

type Point = { x: number; y: number }
type Box = Point & { w: number; h: number }

/** A new node record: a document, a post-it or a session placed at (x, y), minimized, at order `z`. */
export type Placement = { id: string; kind: NodeKind; contentId: string; x: number; y: number; z: string; createdAt: number }

export function placementPatch({ id, kind, contentId, x, y, z, createdAt }: Placement): Patch {
  const { w, h } = NODE_SIZES[kind].minimized
  return {
    recordId: id,
    recordType: 'node',
    set: { kind, content_id: contentId, x, y, w, h, mode: 'minimized', z, created_at: createdAt },
  }
}

type NewConnector = { id: string; from: ConnectorEnd; to: ConnectorEnd; createdAt: number; arrows?: Record<string, string> | undefined }

/** A new connector: each end bound to an item (with its anchor, if any) or free at a point (#156). */
export function connectorPatch(connector: NewConnector): Patch {
  const set: Record<string, unknown> = { from: endField(connector.from), to: endField(connector.to), created_at: connector.createdAt }
  if (connector.arrows) set.arrows = connector.arrows
  return { recordId: connector.id, recordType: 'connector', set }
}

/** Fields set on a connector: an end (rebound or freed), `bend`, `label_at`, routing, arrows. */
export function connectorUpdatePatch(id: string, set: Record<string, unknown>): Patch {
  const fields = Object.fromEntries(Object.entries(set).map(([field, value]) => [field, field === 'from' || field === 'to' ? endField(value as ConnectorEnd) : value]))
  return { recordId: id, recordType: 'connector', set: fields }
}

/** A connector's label; an empty label unsets it. */
export const labelPatch = (id: string, label: string): Patch => ({ recordId: id, recordType: 'connector', set: { label: label || null } })

/** The record type of a placed item: a shape (#155) and text (#157) are their own, every component kind is a `node`. */
export function recordTypeOf(kind: string): 'shape' | 'text' | 'node' {
  if (kind === 'shape' || kind === 'text') return kind
  return 'node'
}

/** Moves nodes and shapes by `delta`, one patch per item. */
export const movePatches = (items: readonly BoardNode[], delta: Point): Patch[] =>
  items.map((item) => ({ recordId: item.id, recordType: recordTypeOf(item.kind), set: { x: item.x + delta.x, y: item.y + delta.y } }))

/** A new shape record: its type, box and order. Style and text are unset until someone sets them. */
export type ShapePlacement = { id: string; shape: string; box: Box; z: string; createdAt: number }

export const shapePlacementPatch = ({ id, shape, box, z, createdAt }: ShapePlacement): Patch => ({
  recordId: id,
  recordType: 'shape',
  set: { shape, x: box.x, y: box.y, w: box.w, h: box.h, z, created_at: createdAt },
})

/** A shape's text; an empty text unsets the field. Nothing when it is already that text. */
export function shapeTextPatch(record: SceneRecord | undefined, text: string): Patch | undefined {
  if (record?.type !== 'shape') return undefined
  const before = typeof record.fields.text === 'string' ? record.fields.text : ''
  return before === text ? undefined : { recordId: record.id, recordType: 'shape', set: { text: text === '' ? null : text } }
}

/** A resize of a shape: its box, with only the fields that changed. */
export function shapeBoxPatch(record: SceneRecord | undefined, box: Box): Patch | undefined {
  if (record?.type !== 'shape') return undefined
  const set: Record<string, unknown> = {}
  for (const side of ['x', 'y', 'w', 'h'] as const) if (box[side] !== record.fields[side]) set[side] = box[side]
  return Object.keys(set).length === 0 ? undefined : { recordId: record.id, recordType: 'shape', set }
}

const isMode = (value: unknown): value is NodeMode => value === 'minimized' || value === 'expanded'

/**
 * A resize made in `mode`: the node remembers the size for that mode, and takes it now only if it
 * is still in that mode (a peer may have toggled the mode while the person was dragging).
 */
export function resizePatch(record: SceneRecord | undefined, mode: NodeMode, box: NodeSize & { x?: number; y?: number }): Patch | undefined {
  if (record?.type !== 'node') return undefined
  const set: Record<string, unknown> = { [`${mode}_size`]: { w: box.w, h: box.h } }
  if (record.fields.mode !== mode) return { recordId: record.id, recordType: 'node', set }
  Object.assign(set, { w: box.w, h: box.h })
  // A top or left handle moves the node as well as sizing it.
  if (box.x !== undefined && box.x !== record.fields.x) set.x = box.x
  if (box.y !== undefined && box.y !== record.fields.y) set.y = box.y
  return { recordId: record.id, recordType: 'node', set }
}

/**
 * Toggles a node between minimized and expanded. The size it leaves is remembered when it differs
 * from that mode's size; it takes the other mode's remembered (or default) size. A session node has
 * one size, so it is left alone.
 */
export function toggleModePatch(record: SceneRecord | undefined): Patch | undefined {
  if (record?.type !== 'node') return undefined
  const { fields } = record
  if (typeof fields.kind !== 'string' || !componentOf(fields.kind).resizable || !isMode(fields.mode)) return undefined
  const next: NodeMode = fields.mode === 'minimized' ? 'expanded' : 'minimized'
  const size = nodeModeSize(fields, fields.kind, next)
  const current = nodeModeSize(fields, fields.kind, fields.mode)
  const set: Record<string, unknown> = { mode: next, w: size.w, h: size.h }
  if (fields.w !== current.w || fields.h !== current.h) set[`${fields.mode}_size`] = { w: fields.w, h: fields.h }
  return { recordId: record.id, recordType: 'node', set }
}

/** Sets or clears `archived_at` on records (nodes and connectors). */
export function archivePatches(records: readonly SceneRecord[], at: number | null): Patch[] {
  return records.map((record) => ({ recordId: record.id, recordType: record.type, set: { archived_at: at } }))
}

/** Points every node that shows `contentId` at `kind` (a post-it promoted to a document). */
export function kindPatches(records: readonly SceneRecord[], contentId: string, kind: NodeKind): Patch[] {
  return records
    .filter((record) => record.type === 'node' && record.fields.content_id === contentId && record.fields.kind !== kind)
    .map((record) => ({ recordId: record.id, recordType: 'node', set: { kind } }))
}
