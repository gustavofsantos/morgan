import { boardTitle, contentTitle, postitText, readNodes, type BoardNode } from './model'
import type { BoardReplicas } from './replicas'
import { useBoardSession, type LoadedBoard } from './useBoard'
import { useViewport } from './useViewport'
import { Toolbar, ZoomLabel } from './Toolbar'
import './board.css'

function DocIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
      <path d="M14 3v5h5" />
    </svg>
  )
}

function NodeView({ node, board }: { node: BoardNode; board: LoadedBoard }) {
  const content = board.contents.get(node.contentId)
  const style = { transform: `translate(${node.x}px, ${node.y}px)`, width: node.w, height: node.h }
  if (node.kind === 'postit') {
    return (
      <div className="node node--postit" style={style} data-node-id={node.id}>
        {postitText(content) || <span className="node__placeholder">Empty note</span>}
      </div>
    )
  }
  const title = contentTitle(content)
  return (
    <article className="node node--doc" style={style} data-node-id={node.id} aria-label={title || 'Untitled document'}>
      <header className="node__header">
        <DocIcon />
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
  const { actor, boardRef, worldRef } = useViewport()
  const title = boardTitle(board.doc) || 'Board'
  return (
    <main ref={boardRef} className="board" aria-label={title}>
      <div ref={worldRef} className="board__world">
        {nodes.map((node) => (
          <NodeView key={node.id} node={node} board={board} />
        ))}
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
