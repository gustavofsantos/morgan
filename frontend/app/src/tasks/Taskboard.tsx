import { useSelector } from '@xstate/react'
import { useCallback } from 'react'
import type { ActorRefFrom } from 'xstate'

import { DisplayIcon, FilterIcon, ListIcon, PlusIcon, TaskboardIcon } from '../ui/icons'
import { BarActions } from '../ui/TopBar'
import { BoardView } from './BoardView'
import { Display } from './Display'
import { listen } from './keys'
import { ListView } from './ListView'
import { groups, shown } from './logic'
import type { taskboardMachine } from './machine'
import { Picker } from './Picker'
import { StatusSettings } from './StatusSettings'
import { TaskPage } from './TaskPage'
import type { TaskboardContext, TaskboardEvent } from './types'

export type TaskboardActor = ActorRefFrom<typeof taskboardMachine>

type Send = (event: TaskboardEvent) => void

interface Props {
  actor: TaskboardActor
  /** The menu is open, so the columns start after it. */
  sidebar: boolean
  /** Copies a task's address. */
  onCopy?: (address: string) => void
}

/** The taskboard's controls in the top bar: the filter, Board or List, Display and New task. */
function Actions({ ctx, send }: { ctx: TaskboardContext; send: Send }) {
  return (
    <BarActions>
      {ctx.filter == null ? (
        <button type="button" className="icon-button" aria-label="Filter" title="Filter (F)" onClick={() => send({ type: 'filter', text: '' })}><FilterIcon /></button>
      ) : (
        <input className="filter" aria-label="Filter" placeholder="Filter by key or title…" autoFocus value={ctx.filter}
          onChange={(event) => send({ type: 'filter', text: event.currentTarget.value })}
          onKeyDown={(event) => { if (event.key === 'Escape') send({ type: 'filter', text: null }) }} />
      )}
      <button type="button" className="icon-button" aria-label={ctx.view === 'board' ? 'Show as list' : 'Show as board'} title="Board or list (⌘B)"
        onClick={() => send({ type: 'toggleView' })}>{ctx.view === 'board' ? <ListIcon /> : <TaskboardIcon />}</button>
      <button type="button" className={ctx.display ? 'chip on' : 'chip'} aria-expanded={ctx.display} onClick={() => send({ type: 'display', open: !ctx.display })}>
        <DisplayIcon />Display
      </button>
      <button type="button" className="primary" title="New task (C)" onClick={() => send({ type: 'compose' })}><PlusIcon />New task</button>
    </BarActions>
  )
}

/** The notice while a task waits to go to its agent: Undo keeps it here. */
function Assigning({ ctx, send }: { ctx: TaskboardContext; send: Send }) {
  const held = ctx.assigning
  if (held == null) return null
  const key = ctx.tasks[held.id]?.key ?? 'The task'
  return (
    <div className="assign-toast" role="status">
      <span>{key} goes to {held.name}'s mailbox</span>
      <button type="button" onClick={() => send({ type: 'undoAssign' })}>Undo</button>
      <button type="button" onClick={() => send({ type: 'sendAssign' })}>Send now</button>
    </div>
  )
}

function Overlays({ ctx, send, onCopy }: { ctx: TaskboardContext; send: Send; onCopy?: (address: string) => void }) {
  const board = ctx.board
  if (board == null) return null
  const tasks = shown(ctx.tasks, ctx.pending)
  const open = tasks.find((task) => task.id === ctx.open)
  const picked = ctx.picking == null ? undefined : tasks.find((task) => task.id === ctx.picking?.id)
  return (
    <>
      {open == null ? null : (
        <TaskPage key={open.id} task={open} board={board} agents={ctx.agents} thread={ctx.thread}
          held={ctx.assigning?.id === open.id} send={send} onCopy={onCopy} />
      )}
      {picked == null || ctx.picking == null ? null : (
        <Picker key={`${ctx.picking.picker}${picked.id}`} kind={ctx.picking.picker} task={picked} board={board} agents={ctx.agents} send={send} />
      )}
      {ctx.settings ? <StatusSettings board={board} send={send} /> : null}
      {ctx.display ? <Display ctx={ctx} send={send} /> : null}
      <Assigning ctx={ctx} send={send} />
    </>
  )
}

/** The taskboard, as Linear's: the statuses as columns of compact tasks, or the same tasks as a list. */
export function Taskboard({ actor, sidebar, onCopy }: Props) {
  const ctx = useSelector(actor, (state) => state.context)
  const keys = useCallback(() => listen(() => actor.getSnapshot().context, actor.send), [actor])
  const board = ctx.board
  const tasks = shown(ctx.tasks, ctx.pending)
  const arrange = { grouping: ctx.view === 'board' ? 'status' as const : ctx.grouping, ordering: ctx.ordering, agents: ctx.agents, filter: ctx.filter }
  const all = board == null ? [] : groups(board, tasks, arrange)
  return (
    <div className={sidebar ? 'taskboard' : 'taskboard wide'} ref={keys}>
      {board != null && ctx.view === 'board' ? <BoardView columns={all} agents={ctx.agents} ctx={ctx} send={actor.send} /> : null}
      {board != null && ctx.view === 'list' ? <ListView groups={all} board={board} agents={ctx.agents} ctx={ctx} send={actor.send} /> : null}
      <Actions ctx={ctx} send={actor.send} />
      <Overlays ctx={ctx} send={actor.send} onCopy={onCopy} />
    </div>
  )
}
