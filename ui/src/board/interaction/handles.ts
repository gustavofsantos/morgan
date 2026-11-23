// The selection's frame on the board (#152): one item shows its transform handles; several show the
// box around them (moving and scaling that box is #158). Pure: callers pass the machines' state.
import type { ActorRefFrom } from 'xstate'
import type { BoardView } from '../boardView'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import type { Box, Point } from './transform'

export type SelectionFacts = {
  ids: readonly string[]
  tool: string
  spaceHeld: boolean
  /** The selection's offset while it is dragged. */
  drag: Point | null
  /** The resized item's box while a handle is dragged. */
  resize: (Box & { id: string }) | null
}

export type SelectionFrame = { box: Box; handles: { id: string } | null }

function union(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null
  const left = Math.min(...boxes.map((box) => box.x))
  const top = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.w))
  const bottom = Math.max(...boxes.map((box) => box.y + box.h))
  return { x: left, y: top, w: right - left, h: bottom - top }
}

function shown(view: BoardView, id: string, facts: SelectionFacts): Box | undefined {
  const node = view.node(id)
  if (!node) return undefined
  const { x, y, w, h } = facts.resize?.id === id ? facts.resize : node
  if (facts.resize?.id === id) return { x, y, w, h }
  return facts.drag ? { x: x + facts.drag.x, y: y + facts.drag.y, w, h } : { x, y, w, h }
}

/** Handles show for one resizable item under the Pointer tool; a session has one size, so it has none. */
function hasHandles(view: BoardView, facts: SelectionFacts): boolean {
  if (facts.ids.length !== 1 || facts.tool !== 'pointer' || facts.spaceHeld) return false
  const node = view.node(facts.ids[0])
  return node !== undefined && node.kind !== 'session'
}

/** The frame to draw around the selection, or null with nothing (on the board) selected. */
export function selectionFrame(view: BoardView, facts: SelectionFacts): SelectionFrame | null {
  const box = union(facts.ids.flatMap((id) => shown(view, id, facts) ?? []))
  if (!box) return null
  return { box, handles: hasHandles(view, facts) ? { id: facts.ids[0] } : null }
}

/** The item whose handles a press can grab, with its box. */
export function handleTarget(view: BoardView, facts: SelectionFacts): { id: string; box: Box } | null {
  const frame = selectionFrame(view, facts)
  return frame?.handles ? { id: frame.handles.id, box: frame.box } : null
}

/** Reads the facts from the viewport and selection machines. */
export function selectionFacts(actor: ActorRefFrom<typeof viewportMachine>, selection: ActorRefFrom<typeof selectionMachine>): SelectionFacts {
  const { tool, spaceHeld } = actor.getSnapshot().context
  const snapshot = selection.getSnapshot()
  const { ids, offset, resizePreview } = snapshot.context
  return { ids, tool, spaceHeld, drag: snapshot.matches('dragging') ? offset : null, resize: resizePreview }
}
