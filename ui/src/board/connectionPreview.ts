import type { BoardView } from './boardView'
import { connectionGeometry, type NodeRect } from './connections'

import type { ScenePreview } from './scene/preview'

type Preview = Pick<ScenePreview, 'get' | 'has' | 'size'>

/** Moves the label chips of connections whose nodes are being dragged or resized; the lines are on the canvas. */
export function connectionPainter(world: HTMLElement) {
  let lastView: BoardView | undefined
  let nodesById = new Map<string, NodeRect>()
  let edges: BoardView['edges'] = []
  let painted = new Set<string>()
  return (view: BoardView, preview: Preview) => {
    if (!preview.size && !painted.size) return
    // The view is a new object after every scene change, so it is its own version.
    if (lastView !== view) {
      nodesById = new Map(view.nodes.map((node) => [node.id, node]))
      edges = view.edges
      lastView = view
    }

    const rect = (id: string): NodeRect | undefined => {
      const node = nodesById.get(id)
      if (!node) return
      const box = preview.get(id)
      return box ? { ...node, ...box } : node
    }
    const next = new Set<string>()
    for (const edge of edges) {
      const changed = preview.has(edge.from) || preview.has(edge.to)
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
