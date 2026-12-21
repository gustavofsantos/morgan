import type { Board, NoteColor } from '@morgan/protocol'

import { CaretDownIcon, LinkIcon, PlusIcon, StackIcon, TaskboardIcon, TrashIcon } from '../ui/icons'
import { NOTE_COLORS } from './colors'
import type { Camera, Size } from './types'

interface Props {
  at: { x: number; y: number }
  camera: Camera
  current: NoteColor
  /** Offered only for a stored note that is not being written. */
  canRemove: boolean
  onColor: (color: NoteColor) => void
  onRemove: () => void
  /** Where "Create task" can make a task of the note; null is a new taskboard. */
  taskboards: Board[]
  onSend: (board: string | null) => void
  /** A member of a diagram: its type's name, and what its own buttons do. */
  member?: { name: string; onConnect: () => void; onLeave: () => void }
  viewport: Size
  /** Opens a strip under the note to write an addendum; absent where the board has no addenda. */
  onAddendum?: () => void
  /** Copies the note's address. */
  onCopyAddress?: () => void
}

/** About how wide the bar is: it is kept inside the viewport, so a note at the right edge still shows it. */
const BAR_WIDTH = { plain: 760, member: 1000 }

/** Keeps the note's text field focused while a swatch is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** "Create task": the taskboards, then a new one. The note stays; the task takes its first line as the title and the rest as the description. */
function SendMenu({ taskboards, onSend }: Pick<Props, 'taskboards' | 'onSend'>) {
  return (
    <details className="send-menu">
      <summary onMouseDown={keepFocus}><TaskboardIcon />Create task<CaretDownIcon /></summary>
      <div className="float send-list" role="menu" aria-label="Create task in">
        {taskboards.map((board) => (
          <button key={board.id} type="button" role="menuitem" onMouseDown={keepFocus} onClick={() => onSend(board.id)}><TaskboardIcon />{board.title}</button>
        ))}
        {taskboards.length === 0 ? null : <div className="send-divider" />}
        <button type="button" role="menuitem" className="send-new" onMouseDown={keepFocus} onClick={() => onSend(null)}><PlusIcon />New kanban</button>
      </div>
    </details>
  )
}

/** The white pill above the selected note: seven colours, Add addendum, Copy address, Create task and Delete. A member shows its type and its own buttons. */
export function ColorBar(props: Props) {
  const { at, camera, current, canRemove, onColor, onRemove, member, viewport } = props
  const width = member == null ? BAR_WIDTH.plain : BAR_WIDTH.member
  const left = Math.min(Math.max(16, at.x * camera.zoom + camera.x), Math.max(16, viewport.w - width - 16))
  const top = at.y * camera.zoom + camera.y
  return (
    <div className="float color-bar" role="toolbar" aria-label="Note color" style={{ left, top }}>
      {member == null ? null : <span className="member-chip">{member.name}</span>}
      {NOTE_COLORS.map((color) => (
        <button key={color.id} type="button" className={color.id === current ? 'swatch on' : 'swatch'}
          aria-label={color.name} aria-pressed={color.id === current} style={{ background: color.fill }}
          onMouseDown={keepFocus} onClick={() => onColor(color.id)} />
      ))}
      {member == null ? null : (
        <>
          <span className="bar-divider" />
          <button type="button" className="bar-connect" onMouseDown={keepFocus} onClick={member.onConnect}>Connect to…</button>
          <button type="button" className="bar-leave" onMouseDown={keepFocus} onClick={member.onLeave}>Take out of the diagram</button>
        </>
      )}
      {canRemove ? (
        <>
          <span className="bar-divider" />
          {props.onAddendum == null ? null : (
            <button type="button" className="bar-addendum" onMouseDown={keepFocus} onClick={props.onAddendum}><StackIcon />Add addendum</button>
          )}
          {props.onCopyAddress == null ? null : (
            <button type="button" className="bar-addendum" onMouseDown={keepFocus} onClick={props.onCopyAddress}><LinkIcon />Copy address</button>
          )}
          <SendMenu taskboards={props.taskboards} onSend={props.onSend} />
          <span className="bar-divider" />
          <button type="button" className="bar-remove" aria-label="Delete" title="Delete (⌫)" onMouseDown={keepFocus} onClick={onRemove}><TrashIcon /></button>
        </>
      ) : null}
    </div>
  )
}
