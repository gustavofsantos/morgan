import type { Lane } from './cards'
import { FOLDED, LATER, split } from './cards'
import { fillOf } from '../board/colors'
import { PlusIcon } from '../ui/icons'
import type { TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

interface Props {
  lane: Lane
  composing: boolean
  naming: boolean
  unfolded: boolean
  dragging: string | null
  agentNotes: ReadonlySet<string>
  send: Send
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

/** Enter saves, Shift+Enter breaks the line, Esc gives up. The first line is the title. */
function Composer({ send }: { send: Send }) {
  return (
    <textarea className="composer" aria-label="Novo cartão" placeholder="Título na primeira linha…" autoFocus rows={3}
      onBlur={(event) => send({ type: 'save', text: event.currentTarget.value })}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          send({ type: 'save', text: event.currentTarget.value })
        }
        if (event.key === 'Escape') {
          event.currentTarget.value = ''
          event.currentTarget.blur()
        }
      }} />
  )
}

/** Where a card dropped on `target` goes: before the card it lands on, or at the end. */
function dropIndex(lane: Lane, target: EventTarget, dragging: string | null): number {
  const others = lane.cards.filter((card) => card.id !== dragging)
  const over = (target as Element).closest?.('[data-card]')?.getAttribute('data-card')
  const index = others.findIndex((card) => card.id === over)
  return index < 0 ? others.length : index
}

export function Column({ lane, composing, naming, unfolded, dragging, agentNotes, send }: Props) {
  const { column, cards } = lane
  const later = column.id === LATER
  const folded = later && !unfolded && cards.length > FOLDED
  const visible = folded ? cards.slice(0, FOLDED) : cards
  return (
    <section className={later ? 'column later' : 'column'} aria-label={column.name}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        send({ type: 'drop', column: column.id, index: dropIndex(lane, event.target, dragging) })
      }}>
      <header className="column-head">
        <Name lane={lane} naming={naming} send={send} />
        <span className="keys">{cards.length}</span>
        <span className="grow" />
        <button type="button" className="icon-button" aria-label={`Novo cartão em ${column.name}`}
          onClick={() => send({ type: 'compose', column: column.id })}><PlusIcon /></button>
      </header>
      {composing ? <Composer send={send} /> : null}
      {visible.map((card) => {
        const { title, rest } = split(card.text)
        return (
          <button key={card.id} type="button" className={card.id === dragging ? 'task dragging' : 'task'} data-card={card.id}
            draggable style={{ background: fillOf(card.color) }}
            onDragStart={(event) => {
              event.dataTransfer?.setData('text/plain', card.id)
              send({ type: 'drag', id: card.id })
            }}
            onDragEnd={() => send({ type: 'dragEnd' })}
            onClick={() => send({ type: 'openCard', id: card.id })}>
            <b>{title === '' ? 'Sem título' : title}</b>
            {rest === '' ? null : <span className="task-rest">{rest}</span>}
            {agentNotes.has(card.id) ? <span className="agent-badge"><i aria-hidden="true" />Agente editando</span> : null}
          </button>
        )
      })}
      {later && cards.length > FOLDED ? (
        <button type="button" className="column-more" onClick={() => send({ type: 'toggleLater' })}>
          {folded ? `+ ${cards.length - FOLDED} cartões` : 'Recolher'}
        </button>
      ) : null}
    </section>
  )
}
