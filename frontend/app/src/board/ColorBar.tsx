import type { NoteColor } from '@morgan/protocol'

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
}

/** Keeps the note's text field focused while a swatch is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** The white pill above the selected note: seven colours and Remover. */
export function ColorBar({ at, camera, current, canRemove, onColor, onRemove }: Props) {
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
          <button type="button" className="bar-remove" onMouseDown={keepFocus} onClick={onRemove}>Remover</button>
        </>
      ) : null}
    </div>
  )
}
