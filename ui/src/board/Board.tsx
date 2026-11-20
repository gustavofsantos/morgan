import { useActorRef, useSelector } from '@xstate/react'
import { useMemo } from 'react'
import { ConnectionLayer } from './ConnectionLayer'
import { connectionsMachine } from './connections'
import { selectionMachine } from './selection'
import { boardTitle, readConnections, readNodes } from './model'
import type { BoardReplicas } from './replicas'
import { useBoardSession } from './useBoard'
import { bindViewport, INITIAL_VIEW } from './gestures'
import { useElementBinding } from './elementBinding'
import { viewportMachine } from './viewport'
import { Toolbar, ZoomLabel } from './Toolbar'
import { NodeView } from './NodeView'
import { applyCommand, bindCommandKeys, bindPlacement, boardState } from './commands'
import { doubleClickAction } from './commandRules'
import './board.css'

export function Board({ replicas }: { replicas: BoardReplicas }) {
  const { board, saveError } = useBoardSession(replicas)
  const nodes = useMemo(() => readNodes(board.doc), [board.doc])
  const selection = useActorRef(selectionMachine)
  const connections = useActorRef(connectionsMachine)
  const actor = useActorRef(viewportMachine, { input: { view: INITIAL_VIEW } })
  const machines = { actor, selection, connections, replicas }
  const boardRef = useElementBinding((board) => {
    const stops = [bindViewport(board, machines), bindPlacement(machines), bindCommandKeys(machines)]
    return () => stops.forEach((stop) => stop())
  })
  const edges = useMemo(() => readConnections(board.doc, nodes), [board.doc, nodes])
  const ids = useSelector(selection, ({ context }) => context.marquee?.ids ?? context.ids)
  const selectedIds = useMemo(() => new Set(ids), [ids])
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  const selectEdge = (id: string, edit: boolean) => {
    const { tool, spaceHeld } = actor.getSnapshot().context
    if (tool !== 'pointer' || spaceHeld) return
    selection.send({ type: 'CLEAR_NODES' })
    connections.send({ type: edit ? 'EDIT' : 'SELECT', id })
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
        if (!(event.target instanceof Element)) return
        const action = doubleClickAction(
          {
            onChrome: !!event.target.closest('[data-board-chrome], [data-resize-handle]'),
            nodeId: event.target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId,
            onDocHeader: !!event.target.closest('.node--doc .node__header'),
          },
          boardState(machines),
        )
        if (action?.type === 'TOGGLE_MODE') replicas.toggleNodeMode(action.id)
        else if (action) applyCommand(action, machines)
      }}
    >
      <div className="board__world">
        <ConnectionLayer actor={connections} board={board} nodes={nodes} edges={edges} replicas={replicas} focusedNodes={selectedIds} selectEdge={selectEdge} />
        {nodes.map((node) => (
          <NodeView
            key={node.id}
            node={node}
            content={board.contents.get(node.contentId)}
            selected={selectedIds.has(node.id)}
            editing={editingId === node.id && board.contents.has(node.contentId)}
            replicas={replicas}
            selection={selection}
          />
        ))}
        <div className="board__marquee" aria-hidden="true" hidden />
      </div>
      {nodes.length === 0 && <p className="board__empty">Empty board. Press D for a document or N for a post-it.</p>}
      <div className="board__chip board__title" data-board-chrome>
        {title}
      </div>
      {saveError ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome title={saveError}>
          Not saved yet. Your changes are kept; retrying.
        </div>
      ) : null}
      <ZoomLabel actor={actor} />
      <Toolbar actor={actor} />
    </main>
  )
}
