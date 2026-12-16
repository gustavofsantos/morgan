import type { Note } from '@morgan/protocol'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { fillOf } from '../board/colors'
import { Inline, InlineTitle } from '../markdown/Inline'
import { WhiteboardIcon } from '../ui/icons'
import { split } from './cards'
import { useCardDrag } from './drag'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  dragging: boolean
  /** How far the dragged card has followed the pointer. */
  offset?: { x: number; y: number }
  /** The line that shows where a dragged card would land, before or after this one. */
  mark?: 'before' | 'after'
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
export function Card({ card, dragging, offset, mark, agent, origin, send, addenda }: Props) {
  const { title, rest } = split(card.text)
  const classes = ['task-wrap', dragging ? 'dragging' : '', mark == null ? '' : `mark-${mark}`].filter(Boolean).join(' ')
  const follow = dragging && offset != null ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined
  return (
    <div className={classes} data-card={card.id} style={follow}>
      <Face card={card} dragging={dragging} agent={agent} origin={origin} send={send} title={title} rest={rest}
        onDragStart={() => addenda?.send({ type: 'collapse', note: card.id })} />
      {addenda == null ? null : <Addenda note={card} actor={addenda} />}
    </div>
  )
}

type FaceProps = Omit<Props, 'addenda' | 'offset' | 'mark'> & { title: string; rest: string; onDragStart: () => void }

function Face({ card, dragging, agent, origin, send, title, rest, onDragStart }: FaceProps) {
  const drag = useCardDrag(card.id, send, onDragStart)
  return (
    <button type="button" className={dragging ? 'task dragging' : 'task'} data-card={card.id}
      style={{ background: fillOf(card.color) }} {...drag}>
      <b>{title === '' ? 'Sem título' : <InlineTitle text={title} />}</b>
      {rest === '' ? null : <span className="task-rest"><Inline text={rest} /></span>}
      {origin == null ? null : <span className="task-origin"><WhiteboardIcon />{origin}</span>}
      {agent ? <span className="agent-badge"><i aria-hidden="true" />Agente editando</span> : null}
    </button>
  )
}
