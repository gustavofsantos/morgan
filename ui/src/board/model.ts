// The board's nodes and connections as the DOM board shows them, derived from the scene store's
// records (scene/adapter.ts). Content docs are read in content.ts. Each kind's sizes come from its
// component spec (components/registry.ts).
import { componentOf, DOC, POSTIT, SESSION, TERMINAL, TODO } from './components/registry'
import type { ContentKind } from './content'
import { keyBetween } from './fractional'
import type { ShapeStyle } from './shapePalette'
import type { Align, TextBlock } from './text/blocks'

/** The component kinds this build knows. A node may carry another (a newer build's): see `BoardNode.kind`. */
export type NodeKind = ContentKind | 'session' | 'terminal'
export type NodeMode = 'minimized' | 'expanded'
export type NodeSize = { w: number; h: number }

export const NODE_SIZES: Record<NodeKind, Record<NodeMode | 'minimum', NodeSize>> = {
  doc: DOC.sizes,
  postit: POSTIT.sizes,
  session: SESSION.sizes,
  terminal: TERMINAL.sizes,
  todo: TODO.sizes,
}

export type BoardNode = {
  id: string
  /** A `NodeKind`, or a kind from a newer build that the board draws as a placeholder. */
  kind: string
  contentId: string
  x: number
  y: number
  w: number
  h: number
  mode: NodeMode
  z: string
}

/**
 * A shape (#155) is a placed item of kind `shape`, so selection, handles, moves and hit-testing see
 * it as they see a node. It has no content doc and no mode: `contentId` is empty. It is in
 * `BoardView.shapes` and `items`, never in `nodes` (those are the components the DOM mounts).
 */
export type BoardShape = BoardNode & { kind: 'shape'; shape: string; text: string; style: ShapeStyle }

/**
 * Board text (#157): words anywhere on the board, drawn on the canvas, edited in place. Like a shape it
 * is a placed item (selectable, movable, resizable) with no content doc. `wrap` is whether its width is
 * set (the text wraps there); otherwise the item is as wide as its longest line.
 */
export type BoardText = BoardNode & { kind: 'text'; blocks: TextBlock[]; size: number; align: Align; wrap: boolean }

/** A connector (#156): bound or free ends, routing, arrows, label and style (connectors/spec.ts). */
export type { BoardConnection } from './connectors/spec'

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function isSize(value: unknown): value is NodeSize {
  if (typeof value !== 'object' || value === null) return false
  const { w, h } = value as { w?: unknown; h?: unknown }
  return isNumber(w) && w > 0 && isNumber(h) && h > 0
}

/** The size a node takes in `mode`: the one it remembers (`minimized_size`, `expanded_size`), or the kind's default. */
export function nodeModeSize(fields: Readonly<Record<string, unknown>>, kind: string, mode: NodeMode): NodeSize {
  const stored = fields[`${mode}_size`]
  return isSize(stored) ? { w: stored.w, h: stored.h } : componentOf(kind).sizes[mode]
}

/** Order to place a node at an end of the stack; `nodes` are in drawing order. */
export function stackKey(nodes: readonly BoardNode[], toFront: boolean): string {
  const key = toFront ? keyBetween(nodes.at(-1)?.z ?? null, null) : keyBetween(null, nodes[0]?.z ?? null)
  if (key === undefined) throw new Error('Board nodes have invalid order keys')
  return key
}
