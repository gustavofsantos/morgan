import type { Agent, Board, Task } from '@morgan/protocol'

import { PlusIcon } from '../ui/icons'
import { Composer } from './Composer'
import type { Group } from './logic'
import { Avatar, PriorityMark, RunChip, StatusMark } from './marks'
import type { TaskboardContext, TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

interface Props {
  groups: Group[]
  board: Board
  agents: Agent[]
  ctx: Pick<TaskboardContext, 'cursor' | 'composing' | 'chained'>
  send: Send
}

const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

type RowProps = { task: Task; board: Board; agents: Agent[]; cursor: boolean; send: Send; widest: string }

function Row({ task, board, agents, cursor, send, widest }: RowProps) {
  const status = board.statuses.find((known) => known.id === task.status)
  return (
    <li>
      <button type="button" className={cursor ? 'task-row on' : 'task-row'} aria-label={`${task.key} ${task.title}`}
        onPointerDown={() => send({ type: 'cursor', id: task.id })} onClick={() => send({ type: 'openTask', id: task.id })}>
        <PriorityMark priority={task.priority} />
        {/* The widest key of the list, unseen, holds the column, so titles line up whatever the prefix. */}
        <span className="task-key" data-widest={widest}>{task.key}</span>
        {status == null ? null : <StatusMark category={status.category} />}
        <span className="row-title">{task.title}</span>
        <RunChip run={task.run} />
        <span className="grow" />
        <span className="row-date">{day(task.createdAt)}</span>
        <Avatar assignee={task.assignee} agents={agents} />
      </button>
    </li>
  )
}

/** The list: a row for each task, under the heads of the groups Display chose. */
export function ListView({ groups, board, agents, ctx, send }: Props) {
  const widest = groups.flatMap((group) => group.tasks).reduce((most, task) => (task.key.length > most.length ? task.key : most), '')
  return (
    <div className="list">
      {groups.map((group) => (
        <section key={group.id} className="list-group" aria-label={group.name}>
          <header className="list-head">
            {group.status == null ? null : <StatusMark category={group.status.category} />}
            <span className="column-name">{group.name}</span>
            <span className="column-count">{group.tasks.length}</span>
            <span className="grow" />
            {group.status == null ? null : (
              <button type="button" className="icon-button small" aria-label={`New task in ${group.name}`}
                onClick={() => send({ type: 'compose', status: group.id })}><PlusIcon /></button>
            )}
          </header>
          {ctx.composing === group.id ? <Composer chained={ctx.chained} send={send} /> : null}
          <ul className="rows">
            {group.tasks.map((task) => <Row key={task.id} task={task} board={board} agents={agents} cursor={ctx.cursor === task.id} send={send} widest={widest} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}
