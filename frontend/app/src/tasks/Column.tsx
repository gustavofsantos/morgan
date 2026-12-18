import type { Column as ColumnData } from '@morgan/protocol'

import type { AddendaActor } from '../addenda/machine'
import { fillOf } from '../board/colors'
import { PlusIcon } from '../ui/icons'
import { Card } from './Card'
import type { Lane } from './cards'
import { markIn } from './cards'
import { ColumnMenu } from './ColumnMenu'
import { Composer } from './Composer'
import { Field } from './Field'
import type { TaskboardContext, TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

interface Props {
  lane: Lane
  /** Where it stands among the columns. */
  at: { index: number; count: number }
  /** The composer, when it is open in this column. */
  composer: Pick<TaskboardContext, 'chained' | 'draftPriority'> | null
  /** What is being edited in the header: its name or its card limit. */
  editing: 'name' | 'limit' | null
  dragging: string | null
  /** Where the dragged card would land, and how far it has followed the pointer. */
  drag: Pick<TaskboardContext, 'over' | 'offset'>
  agentNotes: ReadonlySet<string>
  now?: number
  send: Send
  addenda?: AddendaActor
}

/** The column's tint, from its colour: a light wash of the note colour. */
const tint = (column: ColumnData) => (column.color == null ? undefined : { background: `color-mix(in srgb, ${fillOf(column.color)} 45%, #f4f4f1)` })

/** "4", or "2/3" with a limit; over the limit it says so. */
function Count({ count, limit }: { count: number; limit: number | null }) {
  if (limit == null) return <span className="count">{count}</span>
  return <span className={count > limit ? 'count over' : 'count'} title={`Limit ${limit}`}>{count}/{limit}</span>
}

function Head({ lane, at, editing, send }: Pick<Props, 'lane' | 'at' | 'editing' | 'send'>) {
  const { column, cards } = lane
  if (editing === 'name') {
    return <Field label="Column name" value={column.name} onDone={(name) => send({ type: 'rename', name })} onCancel={() => send({ type: 'cancelName' })} />
  }
  if (editing === 'limit') {
    return (
      <Field label="Card limit" value={column.limit == null ? '' : String(column.limit)} numeric
        onDone={(limit) => send({ type: 'limit', limit: limit.trim() === '' ? null : Math.max(1, Number(limit)) })}
        onCancel={() => send({ type: 'cancelName' })} />
    )
  }
  return (
    <>
      {column.color == null ? null : <i className="sw" style={{ background: fillOf(column.color) }} aria-hidden="true" />}
      <span className="column-name" title="Double-click to rename" onDoubleClick={() => send({ type: 'nameColumn', column: column.id })}>
        {column.name}
      </span>
      <Count count={cards.length} limit={column.limit} />
      <span className="grow" />
      <ColumnMenu column={column} at={at} send={send} />
    </>
  )
}

const markSide = (after: boolean) => (after ? 'after' : 'before')

/** A folded column: a narrow strip with its name and count; a click opens it. */
function Strip({ lane, send }: Pick<Props, 'lane' | 'send'>) {
  const { column, cards } = lane
  return (
    <section className="column strip" aria-label={column.name} data-column={column.id} style={tint(column)}>
      <button type="button" aria-label={`Expand ${column.name}`}
        onClick={() => send({ type: 'patchColumn', column: column.id, patch: { collapsed: false } })}>
        <span className="strip-name">{column.name}</span>
        <span className="count">{cards.length}</span>
      </button>
    </section>
  )
}

export function Column(props: Props) {
  const { lane, composer, dragging, drag, agentNotes, now, send, addenda } = props
  const { column, cards } = lane
  if (column.collapsed && drag.over?.column !== column.id) return <Strip lane={lane} send={send} />
  const target = drag.over?.column === column.id ? drag.over : null
  const mark = markIn(cards, target, dragging)
  const classes = ['column', composer?.chained === true ? 'chained' : '', target == null ? '' : 'drop-target'].filter(Boolean).join(' ')
  return (
    <section className={classes} aria-label={column.name} data-column={column.id} data-color={column.color ?? undefined} style={tint(column)}>
      <header className="column-head"><Head lane={lane} at={props.at} editing={props.editing} send={send} /></header>
      {composer == null ? null : <Composer priority={composer.draftPriority} chained={composer.chained} send={send} />}
      {cards.map((card) => (
        <Card key={card.id} card={card} send={send} dragging={card.id === dragging} agent={agentNotes.has(card.id)} addenda={addenda} now={now}
          offset={card.id === dragging ? drag.offset : undefined} mark={mark?.card === card.id ? markSide(mark.after) : undefined} />
      ))}
      <button type="button" className="add-card" aria-label={`Add card to ${column.name}`} onClick={() => send({ type: 'compose', column: column.id })}>
        <PlusIcon />Add card
      </button>
    </section>
  )
}
