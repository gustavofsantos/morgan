import { useActorRef, useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { connectionGeometry, type connectionsMachine } from './connections'
import { labelEditorMachine } from './labelEditor'
import { type BoardConnection, type BoardNode } from './model'
import { labelConnection } from './boardEdits'
import type { OpenBoard } from './openBoard'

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
  selectEdge: (id: string, edit: boolean) => void
}

/** The connection labels and the label editor. The lines themselves are drawn on the canvas (#151). */
export function ConnectionLayer({ actor, nodes, edges, board, selectEdge }: Props) {
  const selectedId = useSelector(actor, ({ context }) => context.selectedId)
  const editingId = useSelector(actor, ({ context }) => context.editingId)
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const lines = edges.flatMap((edge) => {
    const from = nodesById.get(edge.from)
    const to = nodesById.get(edge.to)
    return from && to && (edge.label || editingId === edge.id) ? [{ edge, ...connectionGeometry(from, to) }] : []
  })
  return (
    <div className="board__connections">
      {lines.map(({ edge, middle }) => (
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
      ))}
    </div>
  )
}
