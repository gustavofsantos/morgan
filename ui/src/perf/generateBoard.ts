// Dev-only synthetic board for perf runs. The plan is pure and seeded, so runs repeat.
// Loading goes through the board edits (boardEdits.ts), so ids (UUIDv7) and order keys (fractional
// `z`) are made exactly as the app makes them; the nodes and the connectors are one batch each.
import { connectorPatch } from '../board/boardPatches'
import { placeContents, type Board } from '../board/boardEdits'
import type { ContentKind } from '../board/content'
import { uuidv7 } from '../board/uuid'

export type GeneratedNode = { kind: ContentKind; x: number; y: number }
/** Indexes into the plan's `nodes`. Every pair appears once. */
export type GeneratedConnection = { from: number; to: number }
export type GeneratedBoard = { nodes: GeneratedNode[]; connections: GeneratedConnection[] }

/** Grid cell wider and taller than a minimized doc (290 x 230), so nodes do not overlap. */
const CELL_W = 340
const CELL_H = 280
const JITTER = 60
const POSTIT_SHARE = 0.3

/** Small seeded PRNG (mulberry32): the same seed gives the same board. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function generateBoard(nodes = 500, connections = 300, seed = 1): GeneratedBoard {
  if (!Number.isInteger(nodes) || nodes < 0) throw new RangeError(`nodes must be a whole number >= 0, got ${nodes}`)
  const pairs = (nodes * (nodes - 1)) / 2
  if (!Number.isInteger(connections) || connections < 0 || connections > pairs) {
    throw new RangeError(`connections must be a whole number from 0 to ${pairs} for ${nodes} nodes, got ${connections}`)
  }
  const next = random(seed)
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes)))
  const boardNodes: GeneratedNode[] = Array.from({ length: nodes }, (_, index) => ({
    kind: next() < POSTIT_SHARE ? 'postit' : 'doc',
    x: (index % columns) * CELL_W + Math.round(next() * JITTER),
    y: Math.floor(index / columns) * CELL_H + Math.round(next() * JITTER),
  }))
  const used = new Set<string>()
  const edges: GeneratedConnection[] = []
  while (edges.length < connections) {
    const a = Math.floor(next() * nodes)
    const b = Math.floor(next() * nodes)
    if (a === b) continue
    const low = Math.min(a, b)
    const high = Math.max(a, b)
    const key = `${low}:${high}`
    if (used.has(key)) continue
    used.add(key)
    edges.push(next() < 0.5 ? { from: low, to: high } : { from: high, to: low })
  }
  return { nodes: boardNodes, connections: edges }
}

/** Adds the plan to an open board: its nodes in one batch, then its connections in another. Returns the ids it added. */
export function loadGeneratedBoard(board: Board, plan: GeneratedBoard): { nodes: string[]; connections: string[] } {
  const nodeIds = placeContents(board, plan.nodes)
  const createdAt = Date.now()
  const connectors = plan.connections.map(({ from, to }) => connectorPatch({ id: uuidv7(createdAt), from: { id: nodeIds[from] }, to: { id: nodeIds[to] }, createdAt }))
  board.scene.applyLocal(connectors)
  return { nodes: nodeIds, connections: connectors.map((patch) => patch.recordId) }
}
