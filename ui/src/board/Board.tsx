import { useActorRef, useSelector } from '@xstate/react'
import { useEffect } from 'react'
import { moveBoardNodes, selectionMachine } from './selection'
import { boardTitle, contentTitle, postitText, readNodes, type BoardNode } from './model'
import type { BoardReplicas } from './replicas'
import { useBoardSession, type LoadedBoard } from './useBoard'
import { useViewport } from './useViewport'
import { Toolbar, ZoomLabel } from './Toolbar'
import { FileIcon } from '../icons'
import './board.css'

type NodeViewProps = {
  node: BoardNode
  board: LoadedBoard
  selected: boolean
  editing: boolean
  onEdit: (text: string) => void
  onFinishEdit: () => void
}

function NodeView({ node, board, selected, editing, onEdit, onFinishEdit }: NodeViewProps) {
  const content = board.contents.get(node.contentId)
  const style = { transform: `translate(${node.x}px, ${node.y}px)`, width: node.w, height: node.h }
  if (node.kind === 'postit') {
    return (
      <div className="node node--postit" style={style} data-node-id={node.id} data-selected={selected || undefined}>
        {editing ? (
          <textarea
            aria-label="Post-it text"
            className="node__postit-input"
            data-board-chrome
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
        ) : postitText(content) || <span className="node__placeholder">Empty note</span>}
      </div>
    )
  }
  const title = contentTitle(content)
  return (
    <article className="node node--doc" style={style} data-node-id={node.id} data-selected={selected || undefined} aria-label={title || 'Untitled document'}>
      <header className="node__header">
        <FileIcon size={14} />
        <span className="node__title">{title || 'Untitled'}</span>
      </header>
      <div className="node__preview" aria-hidden="true">
        <span style={{ width: '62%' }} />
        <span style={{ width: '78%' }} />
        <span style={{ width: '48%' }} />
      </div>
    </article>
  )
}

export function Board({ replicas }: { replicas: BoardReplicas }) {
  const { board, saveError } = useBoardSession(replicas)
  const nodes = readNodes(board.doc)
  const selection = useActorRef(selectionMachine)
  const { actor, boardRef, worldRef, marqueeRef } = useViewport(selection, replicas)
  const ids = useSelector(selection, ({ context }) => context.marquee?.ids ?? context.ids)
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  useEffect(() => {
    const create = actor.on('placeNode', ({ kind, x, y }) => {
      const id = replicas.createNode(kind, x, y)
      selection.send({ type: 'NODE_CREATED', id, kind })
    })
    const move = selection.on('moveNodes', ({ ids, delta }) => {
      replicas.changeBoard((doc) => moveBoardNodes(doc.nodes, ids, delta))
    })
    return () => {
      create.unsubscribe()
      move.unsubscribe()
    }
  }, [actor, replicas, selection])
  const editPostit = (id: string) => {
    const node = nodes.find((item) => item.id === id)
    if (node?.kind === 'postit' && board.contents.has(node.contentId)) {
      selection.send({ type: 'EDIT_POSTIT', id })
    }
  }
  useEffect(() => {
    const onEnter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, button, a, [contenteditable]'))) return
      const { ids, editingId } = selection.getSnapshot().context
      if (ids.length !== 1 || editingId) return
      const board = replicas.snapshot()
      const node = readNodes(board.doc).find((item) => item.id === ids[0])
      if (node?.kind !== 'postit' || !board.contents.has(node.contentId)) return
      event.preventDefault()
      selection.send({ type: 'EDIT_POSTIT', id: node.id })
    }
    window.addEventListener('keydown', onEnter)
    return () => window.removeEventListener('keydown', onEnter)
  }, [replicas, selection])
  const title = boardTitle(board.doc) || 'Board'
  return (
    <main
      ref={boardRef}
      className="board"
      aria-label={title}
      onPointerDownCapture={(event) => {
        if (editingId && !(event.target instanceof Element && event.target.closest('.node__postit-input'))) {
          selection.send({ type: 'FINISH_EDIT' })
        }
      }}
      onDoubleClick={(event) => {
        const { tool, spaceHeld } = actor.getSnapshot().context
        if (tool !== 'pointer' || spaceHeld || !(event.target instanceof Element)) return
        const id = event.target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
        if (id) editPostit(id)
      }}
    >
      <div ref={worldRef} className="board__world">
        {nodes.map((node) => (
          <NodeView
            key={node.id}
            node={node}
            board={board}
            selected={ids.includes(node.id)}
            editing={editingId === node.id && board.contents.has(node.contentId)}
            onEdit={(text) => replicas.updatePostit(node.contentId, text)}
            onFinishEdit={() => selection.send({ type: 'FINISH_EDIT' })}
          />
        ))}
        <div ref={marqueeRef} className="board__marquee" aria-hidden="true" hidden />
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
