// Which component is under the pointer. A mounted component answers through the DOM; when it is drawn
// on the canvas (zoomed out) there is no element, so the scene's spatial index answers instead.
import { connectionGeometry } from '../connections'
import type { BoardNode, BoardShape } from '../model'
import type { OpenBoard } from '../openBoard'
import { handleAt, type Box, type Handle } from '../interaction/transform'
import { onShape } from '../shapes'

/** Which items can be hit; locked items (#162) and frames (#163) plug in here. */
export type HitFilter = (id: string) => boolean
const ANY: HitFilter = () => true

/** A shape is hit on its outline, not its whole box (a diamond's corners are the board's). */
const onItem = (item: BoardNode, point: { x: number; y: number }) => item.kind !== 'shape' || onShape((item as BoardShape).shape, item, point)

/** The topmost active node or shape containing the world point, by drawing order (`z`). */
export function nodeAtPoint(board: OpenBoard, point: { x: number; y: number }, accept: HitFilter = ANY): BoardNode | undefined {
  const view = board.view.getSnapshot()
  let top: BoardNode | undefined
  for (const id of board.scene.query.queryPoint(point.x, point.y)) {
    const item = view.item(id)
    if (item && accept(id) && onItem(item, point) && (!top || item.z > top.z)) top = item
  }
  return top
}

/** The node id under `target` (a DOM component), or under the world point when no element is. */
export function nodeIdAt(target: Element, point: { x: number; y: number }, board: OpenBoard): string | undefined {
  const element = target.closest<HTMLElement>('[data-node-id]')
  if (element) return element.dataset.nodeId
  if (target.closest('[data-edge-chip], [data-board-chrome]')) return undefined
  return nodeAtPoint(board, point)?.id
}

/** Screen pixels around a connection line that still count as on it. */
const EDGE_TOLERANCE = 6

function distanceToSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** The connection whose line passes within a few screen pixels of the world point, nearest first. */
export function edgeAtPoint(board: OpenBoard, point: { x: number; y: number }, scale: number) {
  const view = board.view.getSnapshot()
  let best: { id: string; start: { x: number; y: number }; end: { x: number; y: number }; distance: number } | undefined
  for (const edge of view.edges) {
    const from = view.node(edge.from)
    const to = view.node(edge.to)
    if (!from || !to) continue
    const { start, end } = connectionGeometry(from, to)
    const distance = distanceToSegment(point, start, end)
    if (distance * scale <= EDGE_TOLERANCE && (!best || distance < best.distance)) best = { id: edge.id, start, end, distance }
  }
  return best
}

/** The connection under `target`: its label chip in the DOM, or its line on the canvas. */
export function edgeIdAt(target: Element, point: { x: number; y: number }, at: { board: OpenBoard; scale: number }): string | undefined {
  const chip = target.closest<HTMLElement>('[data-edge-chip]')
  if (chip) return chip.dataset.edgeChip
  if (target.closest('[data-node-id], [data-board-chrome]')) return undefined
  return edgeAtPoint(at.board, point, at.scale)?.id
}

export type Hit =
  | { kind: 'handle'; id: string; handle: Handle }
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | { kind: 'canvas' }

export type HitQuery = {
  board: OpenBoard
  /** The element under the pointer; DOM components and label chips answer first. */
  target: Element
  /** World point. */
  point: { x: number; y: number }
  scale: number
  /** The item showing transform handles, if any. */
  handles?: { id: string; box: Box } | null | undefined
  accept?: HitFilter | undefined
}

function handleHit({ handles, point, scale, accept = ANY }: HitQuery): Hit | undefined {
  if (!handles || !accept(handles.id)) return undefined
  const handle = handleAt(handles.box, point, scale)
  return handle ? { kind: 'handle', id: handles.id, handle } : undefined
}

/** A mounted component or a label chip under the pointer. */
function domHit({ target, accept = ANY }: HitQuery): Hit | undefined {
  const node = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
  if (node && accept(node)) return { kind: 'node', id: node }
  const chip = target.closest<HTMLElement>('[data-edge-chip]')?.dataset.edgeChip
  return chip ? { kind: 'edge', id: chip } : undefined
}

/** What a press lands on: a transform handle, then the topmost node, then a connection, then the canvas. */
export function hitAt(query: HitQuery): Hit {
  const found = handleHit(query) ?? domHit(query)
  if (found) return found
  const top = nodeAtPoint(query.board, query.point, query.accept)
  if (top) return { kind: 'node', id: top.id }
  const edge = edgeAtPoint(query.board, query.point, query.scale)
  return edge ? { kind: 'edge', id: edge.id } : { kind: 'canvas' }
}
