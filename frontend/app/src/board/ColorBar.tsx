import type { Board, NoteColor } from '@morgan/protocol'

import { CaretDownIcon, StackIcon, PlusIcon, TaskboardIcon } from '../ui/icons'
import { NOTE_COLORS } from './colors'
import type { Camera } from './types'

interface Props {
  at: { x: number; y: number }
  camera: Camera
  current: NoteColor
  /** Offered only for a stored note that is not being written. */
  canRemove: boolean
  onColor: (color: NoteColor) => void
  onRemove: () => void
  /** Where "Enviar para taskboard" can take the note; null is a new taskboard. */
  taskboards: Board[]
  onSend: (board: string | null) => void
  /** Opens a strip under the note to write an addendum; absent where the board has no addenda. */
  onAddendum?: () => void
}

/** Keeps the note's text field focused while a swatch is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** "Enviar para taskboard": the taskboards, then a new one. The note moves; it is not copied. */
function SendMenu({ taskboards, onSend }: Pick<Props, 'taskboards' | 'onSend'>) {
  return (
    <details className="send-menu">
      <summary onMouseDown={keepFocus}><TaskboardIcon />Enviar para taskboard<CaretDownIcon /></summary>
      <div className="float send-list" role="menu" aria-label="Enviar para taskboard">
        {taskboards.map((board) => (
          <button key={board.id} type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => onSend(board.id)}><TaskboardIcon />{board.title}</button>
        ))}
        {taskboards.length === 0 ? null : <div className="send-divider" />}
        <button type="button" role="menuitem" className="send-new" onMouseDown={keepFocus} onClick={() => onSend(null)}><PlusIcon />Novo taskboard</button>
      </div>
    </details>
  )
}

/** The white pill above the selected note: seven colours, Adicionar adendo, Enviar para taskboard and Remover. */
export function ColorBar(props: Props) {
  const { at, camera, current, canRemove, onColor, onRemove } = props
  const left = at.x * camera.zoom + camera.x
  const top = at.y * camera.zoom + camera.y
  return (
    <div className="float color-bar" role="toolbar" aria-label="Cor da nota" style={{ left, top }}>
      {NOTE_COLORS.map((color) => (
        <button key={color.id} type="button" className={color.id === current ? 'swatch on' : 'swatch'}
          aria-label={color.name} aria-pressed={color.id === current} style={{ background: color.fill }}
          onMouseDown={keepFocus} onClick={() => onColor(color.id)} />
      ))}
      {canRemove ? (
        <>
          <span className="bar-divider" />
          {props.onAddendum == null ? null : (
            <button type="button" className="bar-addendum" onMouseDown={keepFocus} onClick={props.onAddendum}><StackIcon />Adicionar adendo</button>
          )}
          <SendMenu taskboards={props.taskboards} onSend={props.onSend} />
          <button type="button" className="bar-remove" onMouseDown={keepFocus} onClick={onRemove}>Remover</button>
        </>
      ) : null}
    </div>
  )
}
