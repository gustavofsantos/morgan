import { createSession } from '../session/sessionCore'
import { moveBoardNodes } from './selection'
import { readConnections, readNode, readNodes } from './model'
import { archiveCommand, enterCommand, renameCommand, type BoardState, type Command, type KeyFacts } from './commandRules'
import type { Machines } from './gestures'
import { removalMessage } from './removalToast'

export function bindPlacement({ actor, selection, connections, replicas }: Machines): () => void {
  const create = actor.on('placeNode', ({ kind, x, y }) => {
    if (kind === 'session') {
      // The session is created in the store first; its node goes through the board doc like any node.
      void createSession('').then(
        (session) => {
          const id = replicas.createSessionNode(session.id, x, y)
          connections.send({ type: 'CLEAR' })
          selection.send({ type: 'NODE_CREATED', id, kind })
        },
        () => undefined,
      )
      return
    }
    const id = replicas.createNode(kind, x, y)
    connections.send({ type: 'CLEAR' })
    selection.send({ type: 'NODE_CREATED', id, kind })
  })
  const move = selection.on('moveNodes', ({ ids, delta }) => {
    replicas.changeBoard((doc) => moveBoardNodes(doc.nodes, ids, delta))
  })
  const connect = connections.on('createConnection', ({ from, to }) => replicas.createConnection(from, to))
  const resize = selection.on('resizeNode', ({ id, mode, size }) => replicas.resizeNode(id, mode, size))
  const space = actor.on('spaceTap', () => {
    const snapshot = selection.getSnapshot()
    const { ids, editingId } = snapshot.context
    if (snapshot.matches('idle') && ids.length === 1 && !editingId) replicas.toggleNodeMode(ids[0])
  })
  return () => {
    connect.unsubscribe()
    create.unsubscribe()
    move.unsubscribe()
    resize.unsubscribe()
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

/** Reads the current state of the machines and replicas for the rules in commandRules.ts. */
export function boardState({ actor, selection, connections, replicas }: Machines): BoardState {
  const { tool, spaceHeld } = actor.getSnapshot().context
  const nodes = selection.getSnapshot()
  const edges = connections.getSnapshot().context
  const doc = replicas.snapshot()
  return {
    tool,
    spaceHeld,
    nodeIds: nodes.context.ids,
    nodesIdle: nodes.matches('idle'),
    editingNodeId: nodes.context.editingId,
    selectedEdgeId: edges.selectedId,
    editingEdgeId: edges.editingId,
    get edgeExists() {
      return !!edges.selectedId && readConnections(doc.doc, readNodes(doc.doc)).some((edge) => edge.id === edges.selectedId)
    },
    node: (id) => {
      const node = readNode(doc.doc, id)
      return node ? { ...node, contentLoaded: doc.contents.has(node.contentId) } : undefined
    },
  }
}

/** Applies a decision from commandRules.ts. Returns whether the event should be consumed. */
export function applyCommand(command: Command, { selection, connections, replicas, removals }: Machines): boolean {
  switch (command.type) {
    case 'SELECT_EDGE':
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: command.edit ? 'EDIT' : 'SELECT', id: command.id })
      return true
    case 'EDIT_EDGE':
      connections.send({ type: 'EDIT', id: command.id })
      return true
    case 'EDIT_POSTIT':
      connections.send({ type: 'CLEAR' })
      selection.send({ type: 'EDIT_POSTIT', id: command.id })
      return true
    case 'EDIT_TITLE':
      // `editingId` is the node being edited in place: a post-it's text, a document's title.
      connections.send({ type: 'CLEAR' })
      selection.send({ type: 'EDIT_POSTIT', id: command.id })
      return true
    case 'UNDO_ARCHIVE': {
      const last = removals.getSnapshot().context.last
      if (!last) return false
      replicas.restore(last)
      removals.send({ type: 'UNDONE' })
      return true
    }
    case 'ARCHIVE': {
      const doc = replicas.snapshot().doc
      const kinds = command.nodeIds.flatMap((id) => readNode(doc, id)?.kind ?? [])
      const removal = replicas.archive(command.nodeIds, command.connectionIds)
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: 'CLEAR' })
      if (removal) removals.send({ type: 'REMOVED', removal, message: removalMessage(kinds, removal.connections.length) })
      return true
    }
  }
}

/** One window keydown listener for Enter, Delete/Backspace and undo; the rules are in commandRules.ts. */
export function bindCommandKeys(machines: Machines): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const keys = keyFacts(event)
    const state = boardState(machines)
    const command = enterCommand(keys, state) ?? renameCommand(keys, state) ?? archiveCommand(keys, state)
    if (command && applyCommand(command, machines)) event.preventDefault()
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
