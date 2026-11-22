// Which component is under the pointer. A mounted component answers through the DOM; when it is drawn
// on the canvas (zoomed out) there is no element, so the scene's spatial index answers instead.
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
  if (target.closest('[data-edge-id], [data-edge-chip]')) return undefined
  return nodeAtPoint(board, point)?.id
}
