import { useSelector } from '@xstate/react'
import type { Board } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'

import type { AddendaActor } from '../addenda/machine'
import { SearchIcon } from '../ui/icons'
import { useNoteMenu } from '../ui/NoteMenu'
import { CardSheet } from './CardSheet'
import { lanes, shown } from './cards'
import { Column } from './Column'
import type { taskboardMachine } from './machine'

export type TaskboardActor = ActorRefFrom<typeof taskboardMachine>

const NONE: ReadonlySet<string> = new Set()

interface Props {
  actor: TaskboardActor
  /** All boards, to name the whiteboard a card came from. */
  boards: Board[]
  /** The menu is open, so the columns start after it. */
  sidebar: boolean
  agentNotes?: ReadonlySet<string>
  onFind?: () => void
  onOpenBoard: (board: string) => void
  /** The stacks of addenda under the cards. */
  addenda?: AddendaActor
  /** Copies a card's address, from the menu a right-click opens on it. */
  onCopy?: (address: string) => void
}

/** The taskboard: Talvez, Fazendo, Feito and Depois, side by side; a card is a note in a column. */
export function Taskboard({ actor, boards, sidebar, agentNotes = NONE, onFind, onOpenBoard, addenda, onCopy }: Props) {
  const { onContextMenu, menu } = useNoteMenu(onCopy)
  const ctx = useSelector(actor, (state) => state.context)
  const cards = shown(ctx.notes, ctx.pending)
  const open = cards.find((card) => card.id === ctx.open)
  const origin = boards.find((board) => board.id === open?.originBoardId)?.title ?? null
  const origins = new Map(boards.map((board) => [board.id, board.title]))
  const composer = { color: ctx.draftColor, chained: ctx.chained }
  return (
    <div className={sidebar ? 'taskboard' : 'taskboard wide'} onContextMenu={onContextMenu}>
      <div className="columns">
        {lanes(ctx.board, cards).map((lane, at) => (
          <Column key={lane.column.id} lane={lane} composer={ctx.composing === lane.column.id ? composer : null}
            hint={at === 0 && cards.length === 0} origins={origins}
            naming={ctx.naming === lane.column.id} unfolded={ctx.unfolded} dragging={ctx.dragging} drag={ctx}
            agentNotes={agentNotes} send={actor.send} addenda={addenda} />
        ))}
      </div>
      <div className="float pill actions">
        <button type="button" className="icon-button" aria-label="Achar ou executar" title="Achar ou executar (⌘K)" onClick={onFind}><SearchIcon /></button>
        <button type="button" className="primary" onClick={() => actor.send({ type: 'compose' })}>+ Cartão</button>
      </div>
      {open != null && ctx.board != null ? (
        <CardSheet key={open.id} card={open} board={ctx.board} origin={origin} send={actor.send} onOrigin={onOpenBoard} addenda={addenda} />
      ) : null}
      {menu}
    </div>
  )
}
