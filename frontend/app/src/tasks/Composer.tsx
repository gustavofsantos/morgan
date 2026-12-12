import type { NoteColor } from '@morgan/protocol'

import { fillOf, NOTE_COLORS } from '../board/colors'
import type { TaskboardEvent } from './types'

interface Props {
  color: NoteColor
  /** A card was just saved from here, and this is the next one. */
  chained: boolean
  send: (event: TaskboardEvent) => void
}

/** Keeps the text field focused while a swatch is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** Enter saves and opens the next one, Shift+Enter breaks the line, Esc gives up. The first line is the title. */
export function Composer({ color, chained, send }: Props) {
  return (
    <div className="composer">
      <textarea aria-label="Novo cartão" placeholder={chained ? 'Próximo cartão…' : 'Escreva…'} autoFocus rows={3}
        style={{ background: fillOf(color) }}
        onBlur={(event) => send({ type: 'save', text: event.currentTarget.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send({ type: 'save', text: event.currentTarget.value, more: true })
            event.currentTarget.value = ''
          }
          if (event.key === 'Escape') {
            event.currentTarget.value = ''
            event.currentTarget.blur()
          }
        }} />
      <div className="composer-colors">
        {NOTE_COLORS.map((known) => (
          <button key={known.id} type="button" className={known.id === color ? 'swatch on' : 'swatch'}
            aria-label={known.name} aria-pressed={known.id === color} style={{ background: known.fill }}
            onMouseDown={keepFocus} onClick={() => send({ type: 'composeColor', color: known.id })} />
        ))}
      </div>
      <p className="composer-hint">Enter salva · Shift+Enter quebra linha · Esc cancela</p>
    </div>
  )
}
