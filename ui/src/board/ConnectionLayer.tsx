import { useActorRef, useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { labelEditorMachine } from './labelEditor'
import { labelConnection } from './boardEdits'
import type { BoardView } from './boardView'
import type { connectionsMachine } from './connections'
import { frameLayouts } from './connectors/layout'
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
  view: BoardView
  board: OpenBoard
  selectEdge: (id: string, edit: boolean) => void
}

/**
 * The connection labels and the label editor, at each label's place along its line (#156). The lines
 * are drawn on the canvas (#151); a label being dragged follows the connections machine's drag.
 */
export function ConnectionLayer({ actor, view, board, selectEdge }: Props) {
  const selectedId = useSelector(actor, ({ context }) => context.selectedId)
  const editingId = useSelector(actor, ({ context }) => context.editingId)
  const drag = useSelector(actor, ({ context }) => (context.drag?.kind === 'label' ? context.drag : null))
  const lines = frameLayouts(view, { preview: () => undefined, drag }).filter(({ connection }) => connection.label || editingId === connection.id)
  return (
    <div className="board__connections">
      {lines.map(({ connection: edge, label: middle }) => (
          <div key={edge.id} className="board__edge-chip" data-edge-chip={edge.id} data-selected={selectedId === edge.id || undefined} style={{ left: middle.x, top: middle.y }}>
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
