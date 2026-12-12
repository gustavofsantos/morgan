import type { Note } from '@morgan/protocol'

import { fillOf } from '../board/colors'
import { WhiteboardIcon } from '../ui/icons'
import { split } from './cards'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  dragging: boolean
  agent: boolean
  /** The title of the whiteboard the card came from, if it still exists. */
  origin: string | undefined
  send: (event: TaskboardEvent) => void
}

/** A note in a column: its first line as the title, then the start of the rest. */
export function Card({ card, dragging, agent, origin, send }: Props) {
  const { title, rest } = split(card.text)
  return (
    <button type="button" className={dragging ? 'task dragging' : 'task'} data-card={card.id}
      draggable style={{ background: fillOf(card.color) }}
      onDragStart={(event) => {
        event.dataTransfer?.setData('text/plain', card.id)
        send({ type: 'drag', id: card.id })
      }}
      onDragEnd={() => send({ type: 'dragEnd' })}
      onClick={() => send({ type: 'openCard', id: card.id })}>
      <b>{title === '' ? 'Sem título' : title}</b>
      {rest === '' ? null : <span className="task-rest">{rest}</span>}
      {origin == null ? null : <span className="task-origin"><WhiteboardIcon />{origin}</span>}
      {agent ? <span className="agent-badge"><i aria-hidden="true" />Agente editando</span> : null}
    </button>
  )
}
