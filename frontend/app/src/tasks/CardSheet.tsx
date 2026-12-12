import type { Board, Note } from '@morgan/protocol'
import { useRef } from 'react'

import { fillOf, NOTE_COLORS } from '../board/colors'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  board: Board
  /** The title of the whiteboard the card came from, if it still exists. */
  origin: string | null
  send: (event: TaskboardEvent) => void
  onOrigin: (board: string) => void
}

/** An open card: the whole note, floating over the dimmed board. Only text, colour and column. */
export function CardSheet({ card, board, origin, send, onOrigin }: Props) {
  const text = useRef<HTMLTextAreaElement>(null)
  const close = () => send({ type: 'closeCard', text: text.current?.value ?? card.text })
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar o cartão" onClick={close} />
      <div className="sheet" role="dialog" aria-label="Cartão"
        onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
        <div className="sheet-note" style={{ background: fillOf(card.color) }}>
          <textarea ref={text} className="sheet-text" aria-label="Texto do cartão" autoFocus defaultValue={card.text} />
          {origin != null && card.originBoardId != null ? (
            <button type="button" className="sheet-origin" onClick={() => onOrigin(card.originBoardId ?? '')}>
              Veio de {origin}
            </button>
          ) : null}
        </div>
        <div className="sheet-bar">
          <label className="sheet-column">
            Coluna
            <select value={card.column ?? ''} onChange={(event) => send({ type: 'moveTo', id: card.id, column: event.currentTarget.value, index: 0 })}>
              {board.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
            </select>
          </label>
          <span className="bar-divider" />
          {NOTE_COLORS.map((color) => (
            <button key={color.id} type="button" className={color.id === card.color ? 'swatch on' : 'swatch'}
              aria-label={color.name} aria-pressed={color.id === card.color} style={{ background: color.fill }}
              onClick={() => send({ type: 'color', color: color.id })} />
          ))}
          <span className="grow" />
          <button type="button" className="bar-remove" onClick={() => send({ type: 'remove' })}>Excluir</button>
        </div>
      </div>
    </>
  )
}
