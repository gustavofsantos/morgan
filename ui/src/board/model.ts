// The board's nodes and connections as the DOM board shows them, derived from the scene store's
// records (scene/adapter.ts). Content docs are read in content.ts. Keep sizes in sync with
// crates/morgan-core/src/board.rs.
import type { ContentKind } from './content'
import { keyBetween } from './fractional'

export type NodeKind = ContentKind | 'session'
export type NodeMode = 'minimized' | 'expanded'
export type NodeSize = { w: number; h: number }

export const NODE_SIZES: Record<NodeKind, Record<NodeMode | 'minimum', NodeSize>> = {
  doc: { minimized: { w: 290, h: 230 }, expanded: { w: 760, h: 600 }, minimum: { w: 160, h: 100 } },
  postit: { minimized: { w: 180, h: 150 }, expanded: { w: 360, h: 300 }, minimum: { w: 100, h: 80 } },
  // The 82 px orb and its caption; keep in sync with `NodeKind::Session.default_size` in the core.
  session: { minimized: { w: 148, h: 136 }, expanded: { w: 148, h: 136 }, minimum: { w: 148, h: 136 } },
}

export type BoardNode = {
  id: string
  kind: NodeKind
  contentId: string
  x: number
  y: number
  w: number
  h: number
  mode: NodeMode
  z: string
}

export type BoardConnection = { id: string; from: string; to: string; label: string }

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function isSize(value: unknown): value is NodeSize {
  if (typeof value !== 'object' || value === null) return false
  const { w, h } = value as { w?: unknown; h?: unknown }
  return isNumber(w) && w > 0 && isNumber(h) && h > 0
}

/** The size a node takes in `mode`: the one it remembers (`minimized_size`, `expanded_size`), or the kind's default. */
export function nodeModeSize(fields: Readonly<Record<string, unknown>>, kind: NodeKind, mode: NodeMode): NodeSize {
  const stored = fields[`${mode}_size`]
  return isSize(stored) ? { w: stored.w, h: stored.h } : NODE_SIZES[kind][mode]
}

/** Order to place a node at an end of the stack; `nodes` are in drawing order. */
export function stackKey(nodes: readonly BoardNode[], toFront: boolean): string {
  const key = toFront ? keyBetween(nodes.at(-1)?.z ?? null, null) : keyBetween(null, nodes[0]?.z ?? null)
  if (key === undefined) throw new Error('Board nodes have invalid order keys')
  return key
}
