import { useSelector } from '@xstate/react'
import { useCallback } from 'react'
import type { ActorRefFrom } from 'xstate'

import { DisplayIcon, FilterIcon, ListIcon, PlusIcon, TaskboardIcon } from '../ui/icons'
import { BarActions } from '../ui/TopBar'
import { BoardView } from './BoardView'
import { listen } from './keys'
import { Overlays } from './Overlays'
import { ListView } from './ListView'
import { groups, shown } from './logic'
import type { taskboardMachine } from './machine'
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
      <Overlays ctx={ctx} send={actor.send} sidebar={sidebar} onCopy={onCopy} />
    </div>
  )
}
