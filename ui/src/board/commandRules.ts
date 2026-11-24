// What a key press or double-click means for the board, as pure decisions. No DOM and
// no machines here: callers read the state, ask, then apply the answer. Keeping the
// rules pure makes them testable without a DOM and keeps pointer-move hot paths
// (gestures.ts) free of this logic.
import type { BoardNode } from './model'

export type KeyFacts = {
  key: string
  repeat: boolean
  meta: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  defaultPrevented: boolean
  /** Target is a text field (input, textarea, select, contenteditable). */
  inTextField: boolean
  /** Target is any control that owns Enter (text field, button or link). */
  inControl: boolean
}

export type BoardState = {
  tool: string
  spaceHeld: boolean
  nodeIds: readonly string[]
  nodesIdle: boolean
  editingNodeId: string | null
  selectedEdgeId: string | null
  editingEdgeId: string | null
  /** The selected edge still exists on the board. */
  edgeExists: boolean
  /** Nodes by id, with whether their content is loaded. */
  node: (id: string) => (BoardNode & { contentLoaded: boolean }) | undefined
}

export type Command =
  | { type: 'SELECT_EDGE'; id: string; edit: boolean }
  | { type: 'EDIT_EDGE'; id: string }
  | { type: 'EDIT_POSTIT'; id: string }
  | { type: 'EDIT_SHAPE'; id: string }
  | { type: 'EDIT_TITLE'; id: string }
  | { type: 'UNDO_ARCHIVE' }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'ARCHIVE'; nodeIds: readonly string[]; connectionIds: readonly string[] }
  | { type: 'SELECT_ALL' }

/** The command that edits a node's text in place: a post-it's or a todo list's (once loaded), a shape's or a text item's. */
function editTextCommand(node: { id: string; kind: string; contentLoaded: boolean } | undefined): Command | null {
  if (node?.kind === 'shape' || node?.kind === 'text') return { type: 'EDIT_SHAPE', id: node.id }
  // Entering a terminal (#184): every key then goes to the program.
  if (node?.kind === 'terminal') return { type: 'EDIT_POSTIT', id: node.id }
  return (node?.kind === 'postit' || node?.kind === 'todo') && node.contentLoaded ? { type: 'EDIT_POSTIT', id: node.id } : null
}

export function enterCommand(keys: KeyFacts, state: BoardState): Command | null {
  if (keys.key !== 'Enter' || keys.repeat || keys.meta || keys.ctrl || keys.alt || keys.inControl) return null
  if (state.selectedEdgeId && state.edgeExists) return { type: 'EDIT_EDGE', id: state.selectedEdgeId }
  if (state.nodeIds.length !== 1 || state.editingNodeId) return null
  return editTextCommand(state.node(state.nodeIds[0]))
}

/** F2 renames the single selected document in place. */
export function renameCommand(keys: KeyFacts, state: BoardState): Command | null {
  if (keys.key !== 'F2' || keys.repeat || keys.meta || keys.ctrl || keys.alt || keys.inTextField) return null
  if (state.nodeIds.length !== 1 || state.editingNodeId) return null
  return state.node(state.nodeIds[0])?.kind === 'doc' ? { type: 'EDIT_TITLE', id: state.nodeIds[0] } : null
}

/**
 * ⌘Z / Ctrl+Z undoes the person's last board edit, ⇧⌘Z / Ctrl+Shift+Z redoes it. A text field keeps
 * its own undo (the doc editor, a post-it's textarea).
 */
export function historyCommand(keys: KeyFacts): Command | null {
  if (keys.defaultPrevented || keys.alt || keys.inTextField || !(keys.meta || keys.ctrl)) return null
  if (keys.key.toLowerCase() !== 'z') return null
  return keys.shift ? { type: 'REDO' } : { type: 'UNDO' }
}

export function archiveCommand(keys: KeyFacts, state: BoardState): Command | null {
  if (keys.defaultPrevented || keys.repeat || keys.alt || keys.inTextField) return null
  if ((keys.key !== 'Delete' && keys.key !== 'Backspace') || keys.meta || keys.ctrl) return null
  if (!state.nodesIdle || state.editingNodeId || state.editingEdgeId) return null
  const connectionIds = state.selectedEdgeId ? [state.selectedEdgeId] : []
  if (state.nodeIds.length === 0 && connectionIds.length === 0) return null
  return { type: 'ARCHIVE', nodeIds: state.nodeIds, connectionIds }
}

export type DoubleClickFacts = {
  /** Inside board chrome or a resize handle. */
  onChrome: boolean
  nodeId: string | undefined
  onDocHeader: boolean
}

export type DoubleClickAction = { type: 'OPEN_FOCUS'; id: string } | { type: 'EDIT_POSTIT'; id: string } | { type: 'EDIT_SHAPE'; id: string }

export function doubleClickAction(facts: DoubleClickFacts, state: Pick<BoardState, 'tool' | 'spaceHeld' | 'node'>): DoubleClickAction | null {
  if (state.tool !== 'pointer' || state.spaceHeld || facts.onChrome || !facts.nodeId) return null
  const node = state.node(facts.nodeId)
  // A minimized document opens from anywhere on it; an expanded one only from its header,
  // since a double-click in its editor selects a word.
  if (node?.kind === 'doc') return facts.onDocHeader || node.mode === 'minimized' ? { type: 'OPEN_FOCUS', id: node.id } : null
  return editTextCommand(node) as DoubleClickAction | null
}

/** Clicking an edge selects it (or edits its label); only the pointer tool does, and not while space pans. */
export function edgeSelectCommand(id: string, edit: boolean, state: Pick<BoardState, 'tool' | 'spaceHeld'>): Command | null {
  return state.tool !== 'pointer' || state.spaceHeld ? null : { type: 'SELECT_EDGE', id, edit }
}

/** ⌘A / Ctrl+A selects every item on the board; a text field keeps its own select-all. */
export function selectAllCommand(keys: KeyFacts): Command | null {
  if (keys.defaultPrevented || keys.alt || keys.shift || keys.inTextField || !(keys.meta || keys.ctrl)) return null
  return keys.key.toLowerCase() === 'a' ? { type: 'SELECT_ALL' } : null
}

/**
 * Whether Escape clears the selected items: one step per press, so not while it cancels a gesture or
 * returns another tool to the Pointer, and not while an item is edited in place.
 */
export function escapeClearsSelection(state: Pick<BoardState, 'tool' | 'nodeIds' | 'nodesIdle' | 'editingNodeId'> & { gesture: boolean }): boolean {
  if (state.gesture || state.tool !== 'pointer' || !state.nodesIdle || state.editingNodeId) return false
  return state.nodeIds.length > 0
}
