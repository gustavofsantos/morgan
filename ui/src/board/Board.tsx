import { useActorRef, useSelector } from '@xstate/react'
import { ConnectionLayer } from './ConnectionLayer'
import { connectionsMachine } from './connections'
import { moveBoardNodes, selectionMachine } from './selection'
import { boardTitle, contentTitle, postitText, readConnections, readNodes, type BoardNode } from './model'
import type { BoardReplicas } from './replicas'
import { useBoardSession, type LoadedBoard } from './useBoard'
import { bindViewport, INITIAL_VIEW, type Machines } from './useViewport'
import { useElementBinding } from './elementBinding'
import { viewportMachine } from './viewport'
import { Toolbar, ZoomLabel } from './Toolbar'
import { ExpandIcon, FileIcon, MinimizeIcon } from '../icons'
import './board.css'

type NodeViewProps = {
  node: BoardNode
  board: LoadedBoard
  selected: boolean
  editing: boolean
  onEdit: (text: string) => void
  onFinishEdit: () => void
  onToggleMode: () => void
}

function ResizeGrip() {
  return (
    <span className="node__resize-grip" data-resize-handle aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M11 4L4 11M11 8L8 11" />
      </svg>
    </span>
  )
}

function NodeView({ node, board, selected, editing, onEdit, onFinishEdit, onToggleMode }: NodeViewProps) {
  const content = board.contents.get(node.contentId)
  const style = {
    transform: `translate(${node.x}px, ${node.y}px)`,
    width: `var(--node-preview-w, ${node.w}px)`,
    height: `var(--node-preview-h, ${node.h}px)`,
  }
  const expanded = node.mode === 'expanded'
  if (node.kind === 'postit') {
    return (
      <div className="node node--postit" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined}>
        {editing ? (
          <textarea
            aria-label="Post-it text"
            className="node__postit-input"
            data-board-chrome
            data-node-scroll
            autoFocus
            value={postitText(content)}
            placeholder="Empty note"
            onChange={(event) => onEdit(event.currentTarget.value)}
            onBlur={onFinishEdit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                onFinishEdit()
              }
            }}
          />
        ) : (
          <div className="node__postit-text" data-node-scroll={expanded || undefined}>
            {postitText(content) || <span className="node__placeholder">Empty note</span>}
          </div>
        )}
        <ResizeGrip />
      </div>
    )
  }
  const title = contentTitle(content)
  return (
    <article className="node node--doc" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} aria-label={title || 'Untitled document'}>
      <header className="node__header">
        <FileIcon size={14} />
        <span className="node__title">{title || 'Untitled'}</span>
        <button
          type="button"
          className="node__mode-button"
          aria-label={expanded ? 'Minimize document' : 'Expand document'}
          title={expanded ? 'Minimize (Space)' : 'Expand (Space)'}
          data-board-chrome
          onClick={onToggleMode}
        >
          {expanded ? <MinimizeIcon size={12} /> : <ExpandIcon size={12} />}
        </button>
      </header>
      <div className="node__preview" aria-hidden="true">
        <span style={{ width: '62%' }} />
        <span style={{ width: '78%' }} />
        <span style={{ width: '48%' }} />
      </div>
      <ResizeGrip />
    </article>
  )
}

function bindPlacement({ actor, selection, connections, replicas }: Machines): () => void {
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

function bindEnterKey({ selection, connections, replicas }: Machines): () => void {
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

function bindArchiveKeys({ selection, connections, replicas }: Machines): () => void {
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

export function Board({ replicas }: { replicas: BoardReplicas }) {
  const { board, saveError } = useBoardSession(replicas)
  const nodes = readNodes(board.doc)
  const selection = useActorRef(selectionMachine)
  const connections = useActorRef(connectionsMachine)
  const actor = useActorRef(viewportMachine, { input: { view: INITIAL_VIEW } })
  const boardRef = useElementBinding((board) => {
    const machines = { actor, selection, connections, replicas }
    const stops = [bindViewport(board, machines), bindPlacement(machines), bindEnterKey(machines), bindArchiveKeys(machines)]
    return () => stops.forEach((stop) => stop())
  })
  const edges = readConnections(board.doc, nodes)
  const ids = useSelector(selection, ({ context }) => context.marquee?.ids ?? context.ids)
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  const selectEdge = (id: string, edit: boolean) => {
    const { tool, spaceHeld } = actor.getSnapshot().context
    if (tool !== 'pointer' || spaceHeld) return
    selection.send({ type: 'CLEAR_NODES' })
    connections.send({ type: edit ? 'EDIT' : 'SELECT', id })
  }
  const editPostit = (id: string) => {
    const node = nodes.find((item) => item.id === id)
    if (node?.kind === 'postit' && board.contents.has(node.contentId)) {
      connections.send({ type: 'CLEAR' })
      selection.send({ type: 'EDIT_POSTIT', id })
    }
  }
  const title = boardTitle(board.doc) || 'Board'
  return (
    <main
      ref={boardRef}
      className="board"
      aria-label={title}
      onPointerDownCapture={(event) => {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.matches('.board__edge-input') && event.target !== active) active.blur()
        if (editingId && !(event.target instanceof Element && event.target.closest('.node__postit-input'))) {
          selection.send({ type: 'FINISH_EDIT' })
        }
      }}
      onDoubleClick={(event) => {
        const { tool, spaceHeld } = actor.getSnapshot().context
        if (tool !== 'pointer' || spaceHeld || !(event.target instanceof Element)) return
        if (event.target.closest('[data-board-chrome], [data-resize-handle]')) return
        const id = event.target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
        if (!id) return
        if (event.target.closest('.node--doc .node__header')) replicas.toggleNodeMode(id)
        else editPostit(id)
      }}
    >
      <div className="board__world">
        <ConnectionLayer actor={connections} board={board} nodes={nodes} edges={edges} replicas={replicas} focusedNodes={ids} selectEdge={selectEdge} />
        {nodes.map((node) => (
          <NodeView
            key={node.id}
            node={node}
            board={board}
            selected={ids.includes(node.id)}
            editing={editingId === node.id && board.contents.has(node.contentId)}
            onEdit={(text) => replicas.updatePostit(node.contentId, text)}
            onFinishEdit={() => selection.send({ type: 'FINISH_EDIT' })}
            onToggleMode={() => replicas.toggleNodeMode(node.id)}
          />
        ))}
        <div className="board__marquee" aria-hidden="true" hidden />
      </div>
      {nodes.length === 0 && <p className="board__empty">Empty board. Press D for a document or N for a post-it.</p>}
      <div className="board__chip board__title" data-board-chrome>
        {title}
      </div>
      {saveError && (
        <div className="board__chip board__save-error" role="status" data-board-chrome title={saveError}>
          Not saved yet. Your changes are kept; retrying.
        </div>
      )}
      <ZoomLabel actor={actor} />
      <Toolbar actor={actor} />
    </main>
  )
}
