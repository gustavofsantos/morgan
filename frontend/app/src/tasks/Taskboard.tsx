import { useSelector } from '@xstate/react'
import type { Board } from '@morgan/protocol'
import { useCallback } from 'react'
import type { ActorRefFrom } from 'xstate'

import type { AddendaActor } from '../addenda/machine'
import { FilterIcon, PlusIcon, SearchIcon } from '../ui/icons'
import { useNoteMenu } from '../ui/NoteMenu'
import { CardSheet } from './CardSheet'
import { lanes, shown } from './cards'
import { Column } from './Column'
import { DeleteColumn } from './DeleteColumn'
import { Field } from './Field'
import type { taskboardMachine } from './machine'
import type { TaskboardContext, TaskboardEvent } from './types'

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
  /** Copies a card's address, from the menu a right-click opens on it or from the open card. */
  onCopy?: (address: string) => void
}

/** Typing somewhere, where a letter is a letter and not a key. */
const typing = (target: EventTarget | null) => target instanceof Element && target.closest('input, textarea, [contenteditable="true"]') != null

/** C writes a new card in Maybe; heard on the window while the kanban shows. Returns the cleanup for a ref callback. */
function listen(send: (event: TaskboardEvent) => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'c' || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return
    event.preventDefault()
    send({ type: 'newCardKey' })
  }
  globalThis.addEventListener('keydown', onKey)
  return () => globalThis.removeEventListener('keydown', onKey)
}

function AddColumn({ adding, send }: { adding: boolean; send: (event: TaskboardEvent) => void }) {
  if (adding) {
    return (
      <div className="add-column">
        <Field label="New column" value="" onDone={(name) => send({ type: 'addColumn', name })} onCancel={() => send({ type: 'cancelColumn' })} />
        <span className="capt">↵ add · Esc cancel</span>
      </div>
    )
  }
  return <button type="button" className="add-column" onClick={() => send({ type: 'addingColumn' })}><PlusIcon />Add column</button>
}

function Actions({ ctx, onFind, send }: { ctx: TaskboardContext; onFind?: () => void; send: (event: TaskboardEvent) => void }) {
  return (
    <div className="float pill actions">
      <button type="button" className="icon-button" aria-label="Find or run" title="Find or run (⌘K)" onClick={onFind}><SearchIcon /></button>
      <button type="button" className={ctx.importantOnly ? 'chip on' : 'chip'} aria-pressed={ctx.importantOnly}
        onClick={() => send({ type: 'toggleImportant' })}><FilterIcon />Important only</button>
      <button type="button" className="primary" title="New card (C)" onClick={() => send({ type: 'compose' })}><PlusIcon />Card</button>
    </div>
  )
}

const editingOf = (ctx: TaskboardContext, column: string) => {
  if (ctx.naming === column) return 'name'
  return ctx.limiting === column ? 'limit' : null
}

/** The kanban: its columns side by side, each with its cards; a card is a note in a column. */
export function Taskboard({ actor, boards, sidebar, agentNotes = NONE, onFind, onOpenBoard, addenda, onCopy }: Props) {
  const { onContextMenu, menu } = useNoteMenu(onCopy)
  const ctx = useSelector(actor, (state) => state.context)
  const keys = useCallback(() => listen(actor.send), [actor])
  const cards = shown(ctx.notes, ctx.pending)
  const open = cards.find((card) => card.id === ctx.open)
  const origin = boards.find((board) => board.id === open?.originBoardId)?.title ?? null
  const visible = ctx.importantOnly ? cards.filter((card) => card.priority === 'important') : cards
  const all = lanes(ctx.board, visible)
  return (
    <div className={sidebar ? 'taskboard' : 'taskboard wide'} onContextMenu={onContextMenu} ref={keys}>
      <div className="columns">
        {all.map((lane, index) => (
          <Column key={lane.column.id} lane={lane} at={{ index, count: all.length }} editing={editingOf(ctx, lane.column.id)}
            composer={ctx.composing === lane.column.id ? ctx : null} dragging={ctx.dragging} drag={ctx}
            agentNotes={agentNotes} send={actor.send} addenda={addenda} />
        ))}
        {ctx.board == null ? null : <AddColumn adding={ctx.adding} send={actor.send} />}
      </div>
      <Actions ctx={ctx} onFind={onFind} send={actor.send} />
      {open != null && ctx.board != null ? (
        <CardSheet key={open.id} card={open} board={ctx.board} origin={origin} send={actor.send}
          onOrigin={onOpenBoard} onCopy={onCopy} addenda={addenda} />
      ) : null}
      {ctx.removing != null && ctx.board != null ? (
        <DeleteColumn board={ctx.board} column={ctx.removing} count={cards.filter((card) => card.column === ctx.removing).length} send={actor.send} />
      ) : null}
      {menu}
    </div>
  )
}
