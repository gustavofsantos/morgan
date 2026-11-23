import type { BoardView } from './boardView'
import { connectionGeometry, type NodeRect } from './connections'

type Offset = { x: number; y: number }
type Drag = { ids: readonly string[]; offset: Offset }
export type ResizePreview = { id: string; x: number; y: number; w: number; h: number }

/** Moves the label chips of connections whose nodes are being dragged or resized; the lines are on the canvas. */
export function connectionPainter(world: HTMLElement) {
  let lastView: BoardView | undefined
  let nodesById = new Map<string, NodeRect>()
  let edges: BoardView['edges'] = []
  let painted = new Set<string>()
  return (view: BoardView, drag: Drag | null, resize: ResizePreview | null) => {
    if (!drag && !resize && !painted.size) return
    // The view is a new object after every scene change, so it is its own version.
    if (lastView !== view) {
      nodesById = new Map(view.nodes.map((node) => [node.id, node]))
      edges = view.edges
      lastView = view
    }

    const moving = new Set(drag?.ids)
    const rect = (id: string): NodeRect | undefined => {
      const node = nodesById.get(id)
      if (!node) return
      if (drag && moving.has(id)) return { ...node, x: node.x + drag.offset.x, y: node.y + drag.offset.y }
      if (resize?.id === id) return { ...node, x: resize.x, y: resize.y, w: resize.w, h: resize.h }
      return node
    }
    const next = new Set<string>()
    for (const edge of edges) {
      const changed = moving.has(edge.from) || moving.has(edge.to) || resize?.id === edge.from || resize?.id === edge.to
      if (!changed && !painted.has(edge.id)) continue
      const from = rect(edge.from)
      const to = rect(edge.to)
      if (!from || !to) continue
      const { middle } = connectionGeometry(from, to)
      const chip = world.querySelector<HTMLElement>(`[data-edge-chip="${CSS.escape(edge.id)}"]`)
      if (chip) {
        chip.style.left = `${middle.x}px`
        chip.style.top = `${middle.y}px`
      }
      if (changed) next.add(edge.id)
    }
    painted = next
  }
}
