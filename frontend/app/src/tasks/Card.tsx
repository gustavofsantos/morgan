import type { Note } from '@morgan/protocol'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { InlineTitle } from '../markdown/Inline'
import { DescriptionIcon, LifetimeIcon } from '../ui/icons'
import { split } from './cards'
import { useCardDrag } from './drag'
import { lifetime } from './life'
import { PriorityMark } from './Priority'
import type { TaskboardEvent } from './types'

interface Props {
  card: Note
  dragging: boolean
  /** How far the dragged card has followed the pointer. */
  offset?: { x: number; y: number }
  /** The line that shows where a dragged card would land, before or after this one. */
  mark?: 'before' | 'after'
  agent: boolean
  /** Now, for the card's lifetime. */
  now?: number
  send: (event: TaskboardEvent) => void
  /** The stacks of addenda: the sheets sit under the card, an open stack pushes the cards below. */
  addenda?: AddendaActor
}

/** A note in a column: its first line as the title, and under it its priority, whether it says more, and its age. */
export function Card({ card, dragging, offset, mark, agent, now, send, addenda }: Props) {
  const classes = ['task-wrap', dragging ? 'dragging' : '', mark == null ? '' : `mark-${mark}`].filter(Boolean).join(' ')
  const follow = dragging && offset != null ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined
  return (
    <div className={classes} data-card={card.id} style={follow}>
      <Face card={card} dragging={dragging} agent={agent} now={now} send={send}
        onDragStart={() => addenda?.send({ type: 'collapse', note: card.id })} />
      {addenda == null ? null : <Addenda note={card} actor={addenda} />}
    </div>
  )
}

type FaceProps = Omit<Props, 'addenda' | 'offset' | 'mark'> & { onDragStart: () => void }

function Face({ card, dragging, agent, now, send, onDragStart }: FaceProps) {
  const drag = useCardDrag(card.id, send, onDragStart)
  const { title, rest } = split(card.text)
  const age = lifetime(card, now)
  return (
    <button type="button" className={dragging ? 'task dragging' : 'task'} data-card={card.id} {...drag}>
      <b>{title === '' ? 'Untitled' : <InlineTitle text={title} />}</b>
      {agent ? <span className="agent-badge"><i aria-hidden="true" />Agent editing</span> : null}
      <span className="task-foot">
        <PriorityMark priority={card.priority} />
        <span className="grow" />
        {rest.trim() === '' ? null : <span className="task-more" title="Has a description"><DescriptionIcon /></span>}
        {age == null ? null : <span className="age" title="Lifetime"><LifetimeIcon />{age}d</span>}
      </span>
    </button>
  )
}
