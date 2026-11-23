// Derives the DOM board's nodes and connections (model.ts) from scene records. Archived or malformed
// entries are skipped, not fatal, and a connector counts only between two visible nodes.
import { isOrderKey } from '../fractional'
import type { BoardConnection, BoardNode, BoardShape, NodeMode } from '../model'
import { resolveStyle } from '../shapePalette'
import type { SceneRecord } from './types'

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
// Any kind is kept: one this build does not know is drawn as a placeholder (components/registry.ts).
const isKind = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isMode = (value: unknown): value is NodeMode => value === 'minimized' || value === 'expanded'

/** The id of a connector end: `{ id }` for an item, nothing for a free end (`{ x, y }`). */
function endId(end: unknown): string | undefined {
  if (typeof end !== 'object' || end === null || !('id' in end)) return undefined
  return typeof end.id === 'string' ? end.id : undefined
}

function nodeOf(record: SceneRecord): BoardNode | undefined {
  const f = record.fields
  if (record.type !== 'node' || f.archived_at != null) return undefined
  if (!isKind(f.kind) || !isMode(f.mode) || typeof f.content_id !== 'string') return undefined
  if (typeof f.z !== 'string' || !isOrderKey(f.z)) return undefined
  if (!isNumber(f.x) || !isNumber(f.y) || !isNumber(f.w) || !isNumber(f.h)) return undefined
  return { id: record.id, kind: f.kind, contentId: f.content_id, x: f.x, y: f.y, w: f.w, h: f.h, mode: f.mode, z: f.z }
}

/** A shape needs a positive size, unlike a node (whose kind has a default). */
const hasGeometry = (f: SceneRecord['fields']): f is SceneRecord['fields'] & { x: number; y: number; w: number; h: number; z: string } =>
  isNumber(f.x) && isNumber(f.y) && isNumber(f.w) && isNumber(f.h) && f.w > 0 && f.h > 0 && typeof f.z === 'string' && isOrderKey(f.z)

function shapeOf(record: SceneRecord): BoardShape | undefined {
  const f = record.fields
  if (record.type !== 'shape' || f.archived_at != null || !hasGeometry(f)) return undefined
  const shape = typeof f.shape === 'string' ? f.shape : 'rectangle'
  return {
    id: record.id, kind: 'shape', contentId: '', mode: 'minimized', x: f.x, y: f.y, w: f.w, h: f.h, z: f.z,
    shape, text: typeof f.text === 'string' ? f.text : '', style: resolveStyle(f.style, shape),
  }
}

/** Drawing order: by `z`, then id. */
export function byDrawingOrder(a: BoardNode, b: BoardNode): number {
  if (a.z !== b.z) return a.z < b.z ? -1 : 1
  return a.id < b.id ? -1 : 1
}

/** Derived shapes by record object, like `NodeCache`. */
export type ShapeCache = WeakMap<SceneRecord, BoardShape | null>

/** The board's visible shapes in drawing order. With a cache, unchanged records give the same objects. */
export function sceneShapes(records: readonly SceneRecord[], cache?: ShapeCache): BoardShape[] {
  const shapes = records.flatMap((record) => {
    const known = cache?.get(record)
    if (known !== undefined) return known ?? []
    const shape = shapeOf(record)
    cache?.set(record, shape ?? null)
    return shape ?? []
  })
  return shapes.toSorted(byDrawingOrder)
}

/** Derived nodes by record object. A record is replaced on every change, so an unchanged record keeps its node object. */
export type NodeCache = WeakMap<SceneRecord, BoardNode | null>

function cachedNode(record: SceneRecord, cache: NodeCache | undefined): BoardNode | undefined {
  if (!cache) return nodeOf(record)
  const known = cache.get(record)
  if (known !== undefined) return known ?? undefined
  const node = nodeOf(record)
  cache.set(record, node ?? null)
  return node
}

/** The board's visible nodes in drawing order (by `z`, then id). With a cache, unchanged records give the same node objects. */
export function sceneNodes(records: readonly SceneRecord[], cache?: NodeCache): BoardNode[] {
  return records.flatMap((record) => cachedNode(record, cache) ?? []).toSorted(byDrawingOrder)
}

/** The connectors between two of `nodes`. */
export function sceneConnections(records: readonly SceneRecord[], nodes: readonly BoardNode[]): BoardConnection[] {
  const visible = new Set(nodes.map((node) => node.id))
  const connections: BoardConnection[] = []
  for (const record of records) {
    const f = record.fields
    if (record.type !== 'connector' || f.archived_at != null) continue
    const from = endId(f.from)
    const to = endId(f.to)
    if (!from || !to || from === to || !visible.has(from) || !visible.has(to)) continue
    connections.push({ id: record.id, from, to, label: typeof f.label === 'string' ? f.label : '' })
  }
  return connections
}
