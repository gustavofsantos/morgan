// Which component is under the pointer. A mounted component answers through the DOM; when it is drawn
// on the canvas (zoomed out) there is no element, so the scene's spatial index answers instead.
import { connectionGeometry } from '../connections'
import type { BoardNode } from '../model'
import type { OpenBoard } from '../openBoard'

/** The topmost active node containing the world point, by drawing order (`z`). */
export function nodeAtPoint(board: OpenBoard, point: { x: number; y: number }): BoardNode | undefined {
  const view = board.view.getSnapshot()
  let top: BoardNode | undefined
  for (const id of board.scene.query.queryPoint(point.x, point.y)) {
    const node = view.node(id)
    if (node && (!top || node.z > top.z)) top = node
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
