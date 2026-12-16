import type { Note } from '@morgan/protocol'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { fillOf } from '../board/colors'
import { Inline, InlineTitle } from '../markdown/Inline'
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
  /** The stacks of addenda: the sheets sit under the card, an open stack pushes the cards below. */
  addenda?: AddendaActor
}

/**
 * A note in a column: its first line as the title, then the start of the rest with its inline marks (a chip
 * for each diagram, equation or table); its addenda under it.
 */
export function Card({ card, dragging, agent, origin, send, addenda }: Props) {
  const { title, rest } = split(card.text)
  return (
    <div className="task-wrap" data-card={card.id}>
      <Face card={card} dragging={dragging} agent={agent} origin={origin} send={send} title={title} rest={rest}
        onDragStart={() => addenda?.send({ type: 'collapse', note: card.id })} />
      {addenda == null ? null : <Addenda note={card} actor={addenda} />}
    </div>
  )
}

type FaceProps = Omit<Props, 'addenda'> & { title: string; rest: string; onDragStart: () => void }

function Face({ card, dragging, agent, origin, send, title, rest, onDragStart }: FaceProps) {
  return (
    <button type="button" className={dragging ? 'task dragging' : 'task'} data-card={card.id}
      draggable style={{ background: fillOf(card.color) }}
      onDragStart={(event) => {
        event.dataTransfer?.setData('text/plain', card.id)
        send({ type: 'drag', id: card.id })
        onDragStart()
      }}
      onDragEnd={() => send({ type: 'dragEnd' })}
      onClick={() => send({ type: 'openCard', id: card.id })}>
      <b>{title === '' ? 'Sem título' : <InlineTitle text={title} />}</b>
      {rest === '' ? null : <span className="task-rest"><Inline text={rest} /></span>}
      {origin == null ? null : <span className="task-origin"><WhiteboardIcon />{origin}</span>}
      {agent ? <span className="agent-badge"><i aria-hidden="true" />Agente editando</span> : null}
    </button>
  )
}
