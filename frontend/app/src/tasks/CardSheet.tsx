import type { Board, Note } from '@morgan/protocol'
import { useRef } from 'react'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { fillOf, NOTE_COLORS } from '../board/colors'
import { Select } from '../ui/Select'
import { written } from './cards'
import { SheetText } from './SheetText'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  board: Board
  /** The title of the whiteboard the card came from, if it still exists. */
  origin: string | null
  send: (event: TaskboardEvent) => void
  onOrigin: (board: string) => void
  /** The card's addenda show open under its text. */
  addenda?: AddendaActor
}

/** An open card: the whole note, floating over the dimmed board. Only text, colour and column. */
export function CardSheet({ card, board, origin, send, onOrigin, addenda }: Props) {
  const refs = { title: useRef<HTMLTextAreaElement>(null), body: useRef<HTMLTextAreaElement>(null) }
  const close = () => send({ type: 'closeCard', text: written(refs, card.text) })
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar o cartão" onClick={close} />
      <div className="sheet" role="dialog" aria-label="Cartão"
        onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
        <div className="sheet-note" style={{ background: fillOf(card.color) }}>
          <SheetText text={card.text} color={card.color} refs={refs} />
          {origin != null && card.originBoardId != null ? (
            <button type="button" className="sheet-origin" onClick={() => onOrigin(card.originBoardId ?? '')}>
              Veio de {origin}
            </button>
          ) : null}
        </div>
        {addenda == null ? null : <div className="sheet-addenda"><Addenda note={card} actor={addenda} fixed /></div>}
        <div className="sheet-bar">
          <div className="sheet-column">
            <span>Coluna</span>
            <Select label="Coluna" value={card.column ?? ''}
              options={board.columns.map((column) => ({ id: column.id, label: column.name }))}
              onChange={(column) => send({ type: 'moveTo', id: card.id, column, index: 0 })} />
          </div>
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
