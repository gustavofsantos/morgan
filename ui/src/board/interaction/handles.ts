// The selection's frame on the board (#152): one resizable item shows its transform handles; several
// show the box around them with handles that scale them together (#158). Pure: callers pass the
// machines' state.
import type { ActorRefFrom } from 'xstate'
import type { BoardView } from '../boardView'
import { componentOf } from '../components/registry'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import type { Box } from './transform'

export type SelectionFacts = {
  ids: readonly string[]
  tool: string
  spaceHeld: boolean
  /** Where a gesture in progress shows an item (the scene's preview). */
  preview: (id: string) => Box | undefined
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
  const { x, y, w, h } = facts.preview(id) ?? node
  return { x, y, w, h }
}

/**
 * Handles show under the Pointer tool for one resizable item, or for several items (their box scales
 * them; a session among them keeps its size). One session alone has one size, so it has none.
 */
function hasHandles(view: BoardView, facts: SelectionFacts): boolean {
  if (facts.ids.length === 0 || facts.tool !== 'pointer' || facts.spaceHeld) return false
  const nodes = facts.ids.flatMap((id) => view.node(id) ?? [])
  if (nodes.length > 1) return true
  return nodes.length === 1 && componentOf(nodes[0].kind).resizable
}

/** The frame to draw around the selection, or null with nothing (on the board) selected. */
export function selectionFrame(view: BoardView, facts: SelectionFacts): SelectionFrame | null {
  const box = union(facts.ids.flatMap((id) => shown(view, id, facts) ?? []))
  if (!box) return null
  return { box, handles: hasHandles(view, facts) ? { id: facts.ids[0] } : null }
}

/** The box whose handles a press can grab, named by its first item (the hit's id). */
export function handleTarget(view: BoardView, facts: SelectionFacts): { id: string; box: Box } | null {
  // Asked on every pointer move: rule out the cheap cases before building any box.
  if (!hasHandles(view, facts)) return null
  const box = facts.ids.length === 1 ? shown(view, facts.ids[0], facts) : union(facts.ids.flatMap((id) => shown(view, id, facts) ?? []))
  const id = facts.ids.find((selected) => view.node(selected))
  return box && id ? { id, box } : null
}

/** Reads the facts from the viewport and selection machines and the scene's preview. */
export function selectionFacts(actor: ActorRefFrom<typeof viewportMachine>, selection: ActorRefFrom<typeof selectionMachine>, board: OpenBoard): SelectionFacts {
  const { tool, spaceHeld } = actor.getSnapshot().context
  return { ids: selection.getSnapshot().context.ids, tool, spaceHeld, preview: (id) => board.scene.preview.get(id) }
}
