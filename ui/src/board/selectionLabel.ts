// The selection info chip's text (#158): how many items are selected and, for one, its size in board
// units. During a resize the size follows the preview. Pure, so the chip only renders a string.
import type { BoardView } from './boardView'
import type { ResizedBox } from './selection'

export type SelectionInfoFacts = {
  ids: readonly string[]
  /** The selection machine's resize preview, if a handle is being dragged. */
  resizing: readonly ResizedBox[] | null
}

/** "3 items", or "290 × 230" for one item; empty with nothing selected. */
export function selectionInfo(view: BoardView, facts: SelectionInfoFacts): string {
  const nodes = facts.ids.flatMap((id) => view.node(id) ?? [])
  if (nodes.length === 0) return ''
  if (nodes.length > 1) return `${nodes.length} items`
  const box = facts.resizing?.find((resized) => resized.id === nodes[0].id) ?? nodes[0]
  return `${Math.round(box.w)} × ${Math.round(box.h)}`
}
