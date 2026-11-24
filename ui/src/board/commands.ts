import { createSession } from '../session/sessionCore'
import { archiveCommand, edgeSelectCommand, enterCommand, historyCommand, renameCommand, selectAllCommand, type BoardState, type Command, type KeyFacts } from './commandRules'
import {
  archive, createConnection, createNode, createPointerNode, createShape, createText, followNotes, moveNodes, nudgeNodes, noteToTodo, promotePostit, resizeNodes, restore, toggleNodeMode, updateConnector,
} from './boardEdits'
import { NEW_CONNECTOR_ARROWS } from './connectors/spec'
import { BOARD_TARGET, type MenuAction, type MenuTarget } from './contextMenuMachine'
import type { Machines } from './gestures'
import { bindPreview } from './interaction/preview'
import type { CreationKind } from './viewport'
import { removalMessage } from './removalToast'
import type { Removal } from '../terminal/removeTerminal'
import { copyDocLink } from '../doc/docLink'

export function bindPlacement(machines: Machines): () => void {
  const { actor, selection, connections, board, terminals, terminalRemoval } = machines
  const placed = (id: string, kind: CreationKind) => {
    connections.send({ type: 'CLEAR' })
    selection.send({ type: 'NODE_CREATED', id, kind })
  }
  const create = actor.on('placeNode', ({ kind, x, y }) => {
    if (kind === 'session') {
      // The session is created in the store first; its node is a board record like any node.
      void createSession('').then((session) => placed(createPointerNode(board, { kind, id: session.id }, { x, y }), kind), () => undefined)
    } else if (kind === 'terminal') {
      // A terminal asks for its folder first (#182); its row is created, then its node placed.
      terminals.send({ type: 'OPEN', at: { x, y } })
    } else {
      placed(createNode(board, kind, { x, y }), kind)
    }
  })
  // A removal that named terminals comes back once it may go ahead (#186).
  const removeTerminals = terminalRemoval.on('remove', ({ removal }) => archiveNow(removal, machines))
  const terminal = terminals.on('created', ({ terminal: row, at }) => placed(createPointerNode(board, { kind: 'terminal', id: row.id }, at), 'terminal'))
  const shape = actor.on('placeShape', ({ shape: type, ...box }) => {
    const id = createShape(board, type, box)
    connections.send({ type: 'CLEAR' })
    // The shape starts editing its text at once (#155): `editingId` opens the editor over it.
    selection.send({ type: 'NODE_CREATED', id, kind: 'shape' })
  })
  const text = actor.on('placeText', ({ at, width }) => {
    const id = createText(board, at, width)
    connections.send({ type: 'CLEAR' })
    // New text starts editing at once (#157); an empty one is removed when editing ends.
    selection.send({ type: 'NODE_CREATED', id, kind: 'text' })
  })
  // The gesture's preview updates every frame; one batch per gesture: the selection machine emits a
  // move or a resize once, on release.
  const stopPreview = bindPreview(selection, board)
  const move = selection.on('moveNodes', ({ ids, delta }) => moveNodes(board, ids, delta))
  const nudge = selection.on('nudgeNodes', ({ ids, delta }) => nudgeNodes(board, ids, delta))
  const connect = connections.on('createConnection', ({ from, to }) => {
    const id = createConnection(board, { from, to }, NEW_CONNECTOR_ARROWS)
    if (id) connections.send({ type: 'SELECT', id })
  })
  const reconnect = connections.on('updateConnector', ({ id, set }) => updateConnector(board, id, set))
  const resize = selection.on('resizeNodes', ({ items }) => resizeNodes(board, items))
  const toTodo = selection.on('convertNote', ({ contentId }) => noteToTodo(board, contentId))
  const space = actor.on('spaceTap', () => {
    const snapshot = selection.getSnapshot()
    const { ids, editingId } = snapshot.context
    if (snapshot.matches('idle') && ids.length === 1 && !editingId) toggleNodeMode(board, ids[0])
  })
  return () => {
    stopPreview()
    removeTerminals.unsubscribe()
    terminal.unsubscribe()
    connect.unsubscribe()
    text.unsubscribe()
    reconnect.unsubscribe()
    create.unsubscribe()
    shape.unsubscribe()
    move.unsubscribe()
    nudge.unsubscribe()
    resize.unsubscribe()
    toTodo.unsubscribe()
    space.unsubscribe()
  }
}

const TEXT_FIELD = 'input, textarea, select, [contenteditable]'
const CONTROL = 'input, textarea, select, button, a, [contenteditable]'

function keyFacts(event: KeyboardEvent): KeyFacts {
  const target = event.target instanceof Element ? event.target : null
  return {
    key: event.key, repeat: event.repeat, meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey,
    defaultPrevented: event.defaultPrevented,
    inTextField: !!target?.closest(TEXT_FIELD),
    inControl: !!target?.closest(CONTROL),
  }
}

/** Reads the current state of the machines and the board view for the rules in commandRules.ts. */
export function boardState({ actor, selection, connections, board }: Machines): BoardState {
  const { tool, spaceHeld } = actor.getSnapshot().context
  const nodes = selection.getSnapshot()
  const edges = connections.getSnapshot().context
  const view = board.view.getSnapshot()
  const contents = board.replicas.snapshot().contents
  return {
    tool,
    spaceHeld,
    nodeIds: nodes.context.ids,
    nodesIdle: nodes.matches('idle'),
    editingNodeId: nodes.context.editingId,
    selectedEdgeId: edges.selectedId,
    editingEdgeId: edges.editingId,
    get edgeExists() {
      return !!edges.selectedId && view.edges.some((edge) => edge.id === edges.selectedId)
    },
    node: (id) => {
      const node = view.item(id)
      return node ? { ...node, contentLoaded: contents.has(node.contentId) } : undefined
    },
  }
}

/**
 * Undo or redo one board batch. A note's content follows its node (an Automerge side effect the
 * scene store's history does not replay); the removal toast hides once its removal is undone.
 */
function stepHistory({ board, removals }: Machines, direction: 'undo' | 'redo'): boolean {
  const touched = new Set<string>()
  const stop = board.scene.subscribeAll((ids) => ids.forEach((id) => touched.add(id)))
  const stepped = direction === 'undo' ? board.scene.undo() : board.scene.redo()
  stop()
  if (!stepped) return false
  followNotes(board, touched)
  const last = removals.getSnapshot().context.last
  const view = board.view.getSnapshot()
  if (last && last.nodes.every((id) => view.item(id)) && last.nodes.some((id) => touched.has(id))) removals.send({ type: 'UNDONE' })
  return true
}

function undoArchive({ board, removals }: Machines): boolean {
  const last = removals.getSnapshot().context.last
  if (!last) return false
  restore(board, last)
  removals.send({ type: 'UNDONE' })
  return true
}

/** Applies a decision from commandRules.ts. Returns whether the event should be consumed. */
export function applyCommand(command: Command, machines: Machines): boolean {
  const { selection, connections, board } = machines
  switch (command.type) {
    case 'SELECT_EDGE':
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: command.edit ? 'EDIT' : 'SELECT', id: command.id })
      return true
    case 'EDIT_EDGE':
      connections.send({ type: 'EDIT', id: command.id })
      return true
    case 'EDIT_POSTIT':
    case 'EDIT_TITLE':
    case 'EDIT_SHAPE':
      // `editingId` is the item being edited in place: a post-it's text, a document's title, a shape's text.
      connections.send({ type: 'CLEAR' })
      selection.send({ type: 'EDIT_POSTIT', id: command.id })
      return true
    case 'UNDO':
      return stepHistory(machines, 'undo')
    case 'REDO':
      return stepHistory(machines, 'redo')
    case 'UNDO_ARCHIVE':
      return undoArchive(machines)
    case 'SELECT_ALL':
      connections.send({ type: 'CLEAR' })
      selection.send({ type: 'SELECT', ids: board.view.getSnapshot().items.map((item) => item.id) })
      return true
    case 'ARCHIVE':
      archiveItems(command, machines)
      return true
  }
}

/** Removes the selected items; terminals among them go through the terminal removal first (#186). */
function archiveItems(command: Extract<Command, { type: 'ARCHIVE' }>, machines: Machines): void {
  const view = machines.board.view.getSnapshot()
  const terminals = command.nodeIds.flatMap((id) => {
    const item = view.item(id)
    return item?.kind === 'terminal' ? [item.contentId] : []
  })
  if (terminals.length > 0) machines.terminalRemoval.send({ type: 'REMOVE', removal: command, terminals })
  else archiveNow(command, machines)
}

/** Removes items and connections, and offers to undo it (the toast). */
function archiveNow(command: Removal, { selection, connections, board, removals }: Machines): void {
  const view = board.view.getSnapshot()
  const kinds = command.nodeIds.flatMap((id) => view.item(id)?.kind ?? [])
  const removal = archive(board, command.nodeIds, command.connectionIds)
  selection.send({ type: 'CLEAR_NODES' })
  connections.send({ type: 'CLEAR' })
  if (removal) removals.send({ type: 'REMOVED', removal, message: removalMessage(kinds, removal.connections.length) })
}

/** What the person chose in the context menu, and how the board opens a node in focus. */
export type MenuChoice = { action: MenuAction; target: MenuTarget | null; openFocus: (id: string, animate: boolean) => void }

/** A new todo list at a point, selected and editing its title (#167). */
function placeTodo({ connections, selection, board }: Machines, at: { x: number; y: number }): void {
  const id = createNode(board, 'todo', at)
  connections.send({ type: 'CLEAR' })
  selection.send({ type: 'NODE_CREATED', id, kind: 'todo' })
}

/** A context-menu choice: on the board itself ("New terminal" at the spot right-clicked), or on its node. */
export function chooseMenuAction({ action, target, openFocus }: MenuChoice, machines: Machines): void {
  if (target?.kind === BOARD_TARGET) {
    if (action === 'new-terminal' && target.at) machines.terminals.send({ type: 'OPEN', at: target.at })
    else if (action === 'new-todo' && target.at) placeTodo(machines, target.at)
    return
  }
  const node = target && machines.board.view.getSnapshot().item(target.nodeId)
  if (!node) return
  if (action === 'open-focus') openFocus(node.id, true)
  else if (action !== 'new-terminal' && action !== 'new-todo') applyMenuAction(action, node, machines)
}

/** Selects (or starts editing) a connection, by the rules in commandRules.ts. */
export function selectEdge(machines: Machines, id: string, edit: boolean): void {
  const command = edgeSelectCommand(id, edit, boardState(machines))
  if (command) applyCommand(command, machines)
}

/** A context-menu action on a node, other than opening it in focus (the board's own panel). */
export function applyMenuAction(action: Exclude<MenuAction, 'open-focus' | 'new-terminal' | 'new-todo'>, node: { id: string; contentId: string }, machines: Machines): void {
  if (action === 'copy-link') void copyDocLink(node.contentId).catch(() => undefined)
  else if (action === 'rename') applyCommand({ type: 'EDIT_TITLE', id: node.id }, machines)
  else if (action === 'toggle-mode') toggleNodeMode(machines.board, node.id)
  else if (action === 'edit') applyCommand({ type: 'EDIT_POSTIT', id: node.id }, machines)
  else if (action === 'convert') promotePostit(machines.board, node.contentId)
  else applyCommand({ type: 'ARCHIVE', nodeIds: [node.id], connectionIds: [] }, machines)
}

/** One window keydown listener for Enter, F2, ⌘A, Delete/Backspace, and undo and redo; the rules are in commandRules.ts. */
export function bindCommandKeys(machines: Machines): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const keys = keyFacts(event)
    const state = boardState(machines)
    const command = enterCommand(keys, state) ?? renameCommand(keys, state) ?? historyCommand(keys) ?? selectAllCommand(keys) ?? archiveCommand(keys, state)
    if (command && applyCommand(command, machines)) event.preventDefault()
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
