import { moveBoardNodes } from './selection'
import { readConnections, readNodes } from './model'
import type { Machines } from './gestures'

export function bindPlacement({ actor, selection, connections, replicas }: Machines): () => void {
  const create = actor.on('placeNode', ({ kind, x, y }) => {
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

export function bindEnterKey({ selection, connections, replicas }: Machines): () => void {
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
      (event.target instanceof Element && event.target.closest('input, textarea, select, button, a, [contenteditable]'))) return
    const { selectedId } = connections.getSnapshot().context
    const board = replicas.snapshot()
    const nodes = readNodes(board.doc)
    if (selectedId && readConnections(board.doc, nodes).some((edge) => edge.id === selectedId)) {
      event.preventDefault()
      connections.send({ type: 'EDIT', id: selectedId })
      return
    }
    const { ids, editingId } = selection.getSnapshot().context
    if (ids.length !== 1 || editingId) return
    const node = nodes.find((item) => item.id === ids[0])
    if (node?.kind !== 'postit' || !board.contents.has(node.contentId)) return
    event.preventDefault()
    selection.send({ type: 'EDIT_POSTIT', id: node.id })
  }
  window.addEventListener('keydown', onEnter)
  return () => window.removeEventListener('keydown', onEnter)
}

export function bindArchiveKeys({ selection, connections, replicas }: Machines): () => void {
  const onArchiveKeys = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.altKey ||
      (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return
    const undo = (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z'
    if (undo) {
      if (replicas.undoArchive()) event.preventDefault()
      return
    }
    if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.metaKey || event.ctrlKey) return
    const nodeContext = selection.getSnapshot()
    if (!nodeContext.matches('idle') || nodeContext.context.editingId) return
    const { selectedId, editingId } = connections.getSnapshot().context
    if (editingId) return
    const nodeIds = nodeContext.context.ids
    const connectionIds = selectedId ? [selectedId] : []
    if (nodeIds.length === 0 && connectionIds.length === 0) return
    event.preventDefault()
    replicas.archive(nodeIds, connectionIds)
    selection.send({ type: 'CLEAR_NODES' })
    connections.send({ type: 'CLEAR' })
  }
  window.addEventListener('keydown', onArchiveKeys)
  return () => window.removeEventListener('keydown', onArchiveKeys)
}
