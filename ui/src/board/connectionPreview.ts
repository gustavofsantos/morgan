import type { BoardView } from './boardView'
import { itemBoxes, layoutAll } from './connectors/layout'
import type { ScenePreview } from './scene/preview'

type Preview = Pick<ScenePreview, 'get' | 'has' | 'size'>

/** Moves the label chips of connections whose items are being dragged or resized; the lines are on the canvas. */
export function connectionPainter(world: HTMLElement) {
  let painted = new Set<string>()
  return (view: BoardView, preview: Preview) => {
    if (!preview.size && !painted.size) return
    const touched = (id: string | null) => id !== null && preview.has(id)
    const next = new Set<string>()
    // Only the connections a gesture touches (or touched last frame) are laid out again.
    const edges = view.edges.filter((edge) => touched(edge.from) || touched(edge.to) || painted.has(edge.id))
    for (const { connection, label } of layoutAll(edges, itemBoxes(view, (id) => preview.get(id)))) {
      const changed = touched(connection.from) || touched(connection.to)
      const chip = world.querySelector<HTMLElement>(`[data-edge-chip="${CSS.escape(connection.id)}"]`)
      if (chip) {
        chip.style.left = `${label.x}px`
        chip.style.top = `${label.y}px`
      }
      if (changed) next.add(connection.id)
    }
    painted = next
  }
}
