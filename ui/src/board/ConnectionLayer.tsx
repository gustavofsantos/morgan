import { useActorRef, useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { connectionGeometry, nodesBounds, type connectionsMachine } from './connections'
import { labelEditorMachine } from './labelEditor'
import { type BoardConnection, type BoardNode } from './model'
import { contentTitle } from './content'
import { labelConnection } from './boardEdits'
import type { OpenBoard } from './openBoard'
import type { BoardReplicas } from './replicas'
import { useContent } from './useBoard'

function LabelEditor({ label, save, close }: { label: string; save: (value: string) => void; close: () => void }) {
  const editor = useActorRef(
    labelEditorMachine.provide({ actions: { save: (_, params) => save(params.label), close } }),
    { input: { label } },
  )
  const draft = useSelector(editor, ({ context }) => context.draft)
  return (
    <input
      className="board__edge-input"
      aria-label="Connection label"
      autoFocus
      data-board-chrome
      value={draft}
      maxLength={120}
      onBlur={() => editor.send({ type: 'COMMIT' })}
      onChange={(event) => editor.send({ type: 'CHANGE', value: event.currentTarget.value })}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          editor.send({ type: 'CANCEL' })
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          editor.send({ type: 'COMMIT' })
        }
      }}
    />
  )
}

type Props = {
  actor: ActorRefFrom<typeof connectionsMachine>
  nodes: readonly BoardNode[]
  edges: readonly BoardConnection[]
  board: OpenBoard
  focusedNodes: ReadonlySet<string>
  selectEdge: (id: string, edit: boolean) => void
}

export function ConnectionLayer({ actor, nodes, edges, board, focusedNodes, selectEdge }: Props) {
  const selectedId = useSelector(actor, ({ context }) => context.selectedId)
  const editingId = useSelector(actor, ({ context }) => context.editingId)
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const lines = edges.map((edge) => {
    const from = nodesById.get(edge.from)!
    const to = nodesById.get(edge.to)!
    return { edge, from, to, ...connectionGeometry(from, to) }
  })
  const { left, top, width, height } = nodesBounds(nodes)
  return (
    <div className="board__connections">
      <svg
        width={width}
        height={height}
        viewBox={`${left} ${top} ${width} ${height}`}
        style={{ left, top }}
        className="board__edge-svg"
        aria-label="Connections"
      >
        {lines.map(({ edge, from, to, start, end }) => (
          <EdgeLine
            key={edge.id}
            edge={edge}
            from={from}
            to={to}
            geometry={{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }}
            selected={selectedId === edge.id}
            highlighted={selectedId === edge.id || focusedNodes.has(edge.from) || focusedNodes.has(edge.to)}
            replicas={board.replicas}
            selectEdge={selectEdge}
          />
        ))}
        <line className="board__edge-draft" data-edge-draft visibility="hidden" aria-hidden="true" />
      </svg>
      {lines.map(({ edge, middle }) => (
        edge.label || editingId === edge.id ? (
          <div key={edge.id} className="board__edge-chip" data-edge-chip={edge.id} style={{ left: middle.x, top: middle.y }}>
            {editingId === edge.id ? (
              <LabelEditor
                label={edge.label}
                save={(value) => labelConnection(board, edge.id, value)}
                close={() => actor.send({ type: 'FINISH_EDIT' })}
              />
            ) : (
              <button
                type="button"
                className="board__edge-label"
                aria-label={`Select connection ${edge.label}`}
                aria-pressed={selectedId === edge.id}
                title={edge.label}
                onClick={() => selectEdge(edge.id, false)}
                onDoubleClick={() => selectEdge(edge.id, true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.stopPropagation()
                    selectEdge(edge.id, true)
                  }
                }}
              >
                {edge.label}
              </button>
            )}
          </div>
        ) : null
      ))}
    </div>
  )
}

function EdgeLine({ edge, from, to, geometry, selected, highlighted, replicas, selectEdge }: {
  edge: BoardConnection
  from: BoardNode
  to: BoardNode
  geometry: { x1: number; y1: number; x2: number; y2: number }
  selected: boolean
  highlighted: boolean
  replicas: BoardReplicas
  selectEdge: Props['selectEdge']
}) {
  const fromTitle = useContent(replicas, from.contentId, contentTitle) || (from.kind === 'doc' ? 'Untitled document' : 'Post-it')
  const toTitle = useContent(replicas, to.contentId, contentTitle) || (to.kind === 'doc' ? 'Untitled document' : 'Post-it')
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={edge.label || `Connection from ${fromTitle} to ${toTitle}`}
      aria-pressed={selected}
      className="board__edge"
      data-edge-id={edge.id}
      data-highlighted={highlighted || undefined}
      onClick={() => selectEdge(edge.id, false)}
      onDoubleClick={() => selectEdge(edge.id, true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.code === 'Space') {
          event.preventDefault()
          event.stopPropagation()
          selectEdge(edge.id, event.key === 'Enter')
        }
      }}
    >
      <line {...geometry} className="board__edge-line" aria-hidden="true" />
      <line {...geometry} className="board__edge-hit" aria-hidden="true" />
    </g>
  )
}
