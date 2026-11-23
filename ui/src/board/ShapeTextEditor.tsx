// The in-place text editor of a shape (#155). It opens over the shape's text area when the selection
// machine's `editingId` names a shape: a new shape starts in it, Enter or a double-click on a selected
// one opens it. The text commits as one batch (one undo step) when focus leaves or on Escape; Enter
// is a new line. The canvas stops drawing that shape's text meanwhile (render/paintShapes.ts).
import { useSelector } from '@xstate/react'
import { useState, useSyncExternalStore } from 'react'
import { setShapeText } from './boardEdits'
import type { Machines } from './gestures'
import type { BoardShape } from './model'
import { shapeSpec } from './shapes'

/** Puts the caret at the end of the text when the field mounts. */
function focusEnd(field: HTMLTextAreaElement | null) {
  if (!field) return
  field.focus()
  field.setSelectionRange(field.value.length, field.value.length)
}

function ShapeInput({ shape, machines }: { shape: BoardShape; machines: Machines }) {
  const [draft, setDraft] = useState(shape.text)
  const { selection, board } = machines
  const finish = (text: string) => {
    setShapeText(board, shape.id, text)
    selection.send({ type: 'FINISH_EDIT' })
  }
  return (
    <div className="shape-edit__grow" data-value={draft}>
      <textarea
        ref={focusEnd}
        className="shape-edit__input"
        aria-label="Shape text"
        rows={1}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          finish(event.currentTarget.value)
        }}
      />
    </div>
  )
}

export function ShapeTextEditor({ machines }: { machines: Machines }) {
  const { actor, selection, board } = machines
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  const view = useSelector(actor, ({ context }) => context.view)
  const { shapes } = useSyncExternalStore(board.view.subscribe, board.view.getSnapshot)
  const shape = editingId ? shapes.find((item) => item.id === editingId) : undefined
  if (!shape) return null
  const area = shapeSpec(shape.shape).textBox(shape)
  const { x, y, scale } = view
  const style = { left: x + area.x * scale, top: y + area.y * scale, width: area.w * scale, height: area.h * scale, fontSize: 14 * scale, lineHeight: `${20 * scale}px` }
  return (
    <div className="shape-edit" style={style} data-board-chrome>
      <ShapeInput key={shape.id} shape={shape} machines={machines} />
    </div>
  )
}
