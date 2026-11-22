import type { BoardView } from './boardView'
import { anchor, connectionGeometry, type NodeRect } from './connections'

type Offset = { x: number; y: number }
type Drag = { ids: readonly string[]; offset: Offset }
export type ResizePreview = { id: string; w: number; h: number }
type Draft = { from: string; point: Offset }

function setLine(line: Element, start: Offset, end: Offset) {
  line.setAttribute('x1', String(start.x))
  line.setAttribute('y1', String(start.y))
  line.setAttribute('x2', String(end.x))
  line.setAttribute('y2', String(end.y))
}

/** Paints only edges of changed nodes, in the viewport's gesture frame. */
export function connectionPainter(world: HTMLElement) {
  let lastView: BoardView | undefined
  let nodesById = new Map<string, NodeRect>()
  let edges: BoardView['edges'] = []
  let painted = new Set<string>()
  let draftVisible = false
  return (view: BoardView, drag: Drag | null, resize: ResizePreview | null, draft: Draft | null) => {
    if (!drag && !resize && !draft && !painted.size && !draftVisible) return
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
      if (resize?.id === id) return { ...node, w: resize.w, h: resize.h }
      return node
    }
    const next = new Set<string>()
    for (const edge of edges) {
      const changed = moving.has(edge.from) || moving.has(edge.to) || resize?.id === edge.from || resize?.id === edge.to
      if (!changed && !painted.has(edge.id)) continue
      const from = rect(edge.from)
      const to = rect(edge.to)
      if (!from || !to) continue
      const { start, end, middle } = connectionGeometry(from, to)
      const id = CSS.escape(edge.id)
      const group = world.querySelector(`[data-edge-id="${id}"]`)
      group?.querySelectorAll('line').forEach((line) => setLine(line, start, end))
      const chip = world.querySelector<HTMLElement>(`[data-edge-chip="${id}"]`)
      if (chip) {
        chip.style.left = `${middle.x}px`
        chip.style.top = `${middle.y}px`
      }
      if (changed) next.add(edge.id)
    }
    painted = next

    if (draft || draftVisible) {
      const preview = world.querySelector('[data-edge-draft]')
      const startNode = draft && rect(draft.from)
      draftVisible = !!(draft && startNode)
      preview?.setAttribute('visibility', draftVisible ? 'visible' : 'hidden')
      if (preview && draft && startNode) setLine(preview, anchor(startNode, draft.point), draft.point)
    }
  }
}
