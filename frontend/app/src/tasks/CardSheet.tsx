import type { Board, Note } from '@morgan/protocol'
import { useRef } from 'react'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { CloseIcon, LinkIcon, TrashIcon } from '../ui/icons'
import { Select } from '../ui/Select'
import { written } from './cards'
import { lifeLine } from './life'
import { PriorityPicker } from './Priority'
import { SheetText } from './SheetText'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  board: Board
  /** The title of the whiteboard the card came from, if it still exists. */
  origin: string | null
  now?: number
  send: (event: TaskboardEvent) => void
  onOrigin: (board: string) => void
  onCopy?: (address: string) => void
  /** The card's addenda show open under its text. */
  addenda?: AddendaActor
}

/** An open card, over the dimmed board: its column, priority and lifetime, then its title and description. */
export function CardSheet({ card, board, origin, now, send, onOrigin, onCopy, addenda }: Props) {
  const refs = { title: useRef<HTMLTextAreaElement>(null), body: useRef<HTMLTextAreaElement>(null) }
  const close = () => send({ type: 'closeCard', text: written(refs, card.text) })
  const address = `morgan://note/${card.id}`
  const column = board.columns.find((known) => known.id === card.column)?.name ?? ''
  return (
    <>
      <button type="button" className="scrim" aria-label="Close the card" onClick={close} />
      <div className="sheet" role="dialog" aria-label="Card" onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
        <div className="sheet-top">
          <span className="sheet-address">{address}</span>
          {onCopy == null ? null : <button type="button" className="btn-quiet small" onClick={() => onCopy(address)}><LinkIcon />Copy address</button>}
          <span className="grow" />
          <button type="button" className="icon-button small" aria-label="Close" onClick={close}><CloseIcon /></button>
        </div>
        <div className="sheet-props">
          <span className="capt">Column</span>
          <Select label="Column" value={card.column ?? ''} options={board.columns.map((known) => ({ id: known.id, label: known.name }))}
            onChange={(next) => send({ type: 'moveTo', id: card.id, column: next, index: 0 })} />
          <span className="capt">Priority</span>
          <PriorityPicker value={card.priority} onChange={(priority) => send({ type: 'priority', priority })} />
          <span className="sheet-life">{lifeLine(card, column, now)}</span>
        </div>
        <div className="sheet-note">
          <SheetText text={card.text} refs={refs} />
          {origin != null && card.originBoardId != null ? (
            <button type="button" className="sheet-origin" onClick={() => onOrigin(card.originBoardId ?? '')}>Came from {origin}</button>
          ) : null}
        </div>
        {addenda == null ? null : <div className="sheet-addenda"><Addenda note={card} actor={addenda} fixed /></div>}
        <div className="sheet-bar">
          <span className="capt">Esc close</span>
          <span className="grow" />
          <button type="button" className="bar-remove" onClick={() => send({ type: 'remove' })}><TrashIcon />Delete card</button>
        </div>
      </div>
    </>
  )
}
