import { useSelector } from '@xstate/react'
import { useRef, useState } from 'react'
import type { ActorRefFrom } from 'xstate'
import { connectionGeometry, type connectionsMachine } from './connections'
import { contentTitle, type BoardConnection, type BoardNode } from './model'
import type { BoardReplicas, LoadedBoard } from './replicas'

function LabelEditor({ label, save, close }: { label: string; save: (value: string) => void; close: () => void }) {
  const [initial] = useState(label)
  const [draft, setDraft] = useState(label)
  const finished = useRef(false)
  const commit = () => {
    if (finished.current) return
    finished.current = true
    if (initial !== draft.trim()) save(draft.trim())
    close()
  }
  return (
    <input
      className="board__edge-input"
      aria-label="Connection label"
      autoFocus
      data-board-chrome
      value={draft}
      maxLength={120}
      onBlur={commit}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          finished.current = true
          close()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          commit()
        }
      }}
    />
  )
}

type Props = {
  actor: ActorRefFrom<typeof connectionsMachine>
  board: LoadedBoard
  nodes: readonly BoardNode[]
  edges: readonly BoardConnection[]
  replicas: BoardReplicas
  focusedNodes: readonly string[]
  selectEdge: (id: string, edit: boolean) => void
}

export function ConnectionLayer({ actor, board, nodes, edges, replicas, focusedNodes, selectEdge }: Props) {
  const selectedId = useSelector(actor, ({ context }) => context.selectedId)
  const editingId = useSelector(actor, ({ context }) => context.editingId)
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const name = (node: BoardNode) => contentTitle(board.contents.get(node.contentId)) || (node.kind === 'doc' ? 'Untitled document' : 'Post-it')
  const lines = edges.map((edge) => {
    const from = nodesById.get(edge.from)!
    const to = nodesById.get(edge.to)!
    return { edge, aria: edge.label || `Connection from ${name(from)} to ${name(to)}`, ...connectionGeometry(from, to) }
  })
  let left = 0
  let top = 0
  let right = 1
  let bottom = 1
  for (const node of nodes) {
    left = Math.min(left, node.x)
    top = Math.min(top, node.y)
    right = Math.max(right, node.x + node.w)
    bottom = Math.max(bottom, node.y + node.h)
  }
  const width = right - left
  const height = bottom - top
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
        {lines.map(({ edge, aria, start, end }) => {
          const geometry = { x1: start.x, y1: start.y, x2: end.x, y2: end.y }
          const highlighted = selectedId === edge.id || focusedNodes.includes(edge.from) || focusedNodes.includes(edge.to)
          return (
            <g
              key={edge.id}
              role="button"
              tabIndex={0}
              aria-label={aria}
              aria-pressed={selectedId === edge.id}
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
        })}
        <line className="board__edge-draft" data-edge-draft visibility="hidden" aria-hidden="true" />
      </svg>
      {lines.map(({ edge, middle }) => (
        edge.label || editingId === edge.id ? (
          <div key={edge.id} className="board__edge-chip" data-edge-chip={edge.id} style={{ left: middle.x, top: middle.y }}>
            {editingId === edge.id ? (
              <LabelEditor
                label={edge.label}
                save={(value) => replicas.labelConnection(edge.id, value)}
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
