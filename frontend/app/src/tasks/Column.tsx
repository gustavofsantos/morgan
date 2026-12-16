import type { Lane } from './cards'
import { Card } from './Card'
import { FOLDED, LATER, markIn } from './cards'
import { Composer } from './Composer'
import { PlusIcon } from '../ui/icons'
import type { TaskboardContext, TaskboardEvent } from './types'
import type { AddendaActor } from '../addenda/machine'

type Send = (event: TaskboardEvent) => void

interface Props {
  lane: Lane
  /** The composer, when it is open in this column. */
  composer: Pick<TaskboardContext, 'chained'> & { color: TaskboardContext['draftColor'] } | null
  /** An empty taskboard says how to start, in its first column. */
  hint: boolean
  /** Whiteboard titles by id, for the cards sent from one. */
  origins: ReadonlyMap<string, string>
  naming: boolean
  unfolded: boolean
  dragging: string | null
  /** Where the dragged card would land, and how far it has followed the pointer. */
  drag: Pick<TaskboardContext, 'over' | 'offset'>
  agentNotes: ReadonlySet<string>
  send: Send
  addenda?: AddendaActor
}

function Name({ lane, naming, send }: Pick<Props, 'lane' | 'naming' | 'send'>) {
  const { column } = lane
  if (!naming) {
    return (
      <button type="button" className="column-name" title="Renomear a coluna" onClick={() => send({ type: 'nameColumn', column: column.id })}>
        {column.name}
      </button>
    )
  }
  return (
    <input className="column-input" aria-label="Nome da coluna" autoFocus defaultValue={column.name} maxLength={40}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => send({ type: 'rename', name: event.currentTarget.value })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          event.currentTarget.value = column.name
          event.currentTarget.blur()
        }
      }} />
  )
}

/** What sits above the cards: the open composer, or how to start an empty taskboard. */
function Start({ column, composer, hint, send }: Pick<Props, 'composer' | 'hint' | 'send'> & { column: string }) {
  if (composer != null) return <Composer {...composer} send={send} />
  if (!hint) return null
  return (
    <button type="button" className="column-empty" onClick={() => send({ type: 'compose', column })}>
      <b>Escreva o primeiro cartão</b>
      <span>Clique em + ou digite aqui.</span>
    </button>
  )
}

const classesOf = ({ later, chained, target }: { later: boolean; chained: boolean; target: boolean }) =>
  ['column', later ? 'later' : '', chained ? 'chained' : '', target ? 'drop-target' : ''].filter(Boolean).join(' ')

const markSide = (after: boolean) => (after ? 'after' : 'before')

export function Column({ lane, composer, hint, origins, naming, unfolded, dragging, drag, agentNotes, send, addenda }: Props) {
  const { column, cards } = lane
  const later = column.id === LATER
  const folded = later && !unfolded && cards.length > FOLDED
  const visible = folded ? cards.slice(0, FOLDED) : cards
  const target = drag.over?.column === column.id ? drag.over : null
  const mark = markIn(visible, target, dragging)
  return (
    <section className={classesOf({ later, chained: composer?.chained === true, target: target != null })} aria-label={column.name} data-column={column.id}>
      <header className="column-head">
        <Name lane={lane} naming={naming} send={send} />
        <span className="keys">{cards.length}</span>
        <span className="grow" />
        <button type="button" className="icon-button" aria-label={`Novo cartão em ${column.name}`}
          onClick={() => send({ type: 'compose', column: column.id })}><PlusIcon /></button>
      </header>
      <Start column={column.id} composer={composer} hint={hint} send={send} />
      {visible.map((card) => (
        <Card key={card.id} card={card} send={send} dragging={card.id === dragging} agent={agentNotes.has(card.id)} addenda={addenda}
          offset={card.id === dragging ? drag.offset : undefined} mark={mark?.card === card.id ? markSide(mark.after) : undefined}
          origin={card.originBoardId == null ? undefined : origins.get(card.originBoardId)} />
      ))}
      {later && cards.length > FOLDED ? (
        <button type="button" className="column-more" onClick={() => send({ type: 'toggleLater' })}>
          {folded ? `+ ${cards.length - FOLDED} cartões` : 'Recolher'}
        </button>
      ) : null}
    </section>
  )
}
