import type { Agent } from '@morgan/protocol'

import { PlusIcon } from '../ui/icons'
import { Composer } from './Composer'
import type { Group } from './logic'
import { markIn } from './logic'
import { StatusMark } from './marks'
import { TaskCard } from './TaskCard'
import type { TaskboardContext, TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

interface Props {
  columns: Group[]
  agents: Agent[]
  ctx: Pick<TaskboardContext, 'cursor' | 'composing' | 'chained' | 'dragging' | 'over' | 'offset'>
  send: Send
}

const side = (after: boolean) => (after ? 'after' : 'before')

function Column({ column, agents, ctx, send }: Omit<Props, 'columns'> & { column: Group }) {
  const status = column.status
  const target = ctx.over?.column === column.id ? ctx.over : null
  const mark = markIn(column.tasks, target, ctx.dragging)
  return (
    <section className={target == null ? 'column' : 'column drop-target'} aria-label={column.name} data-column={column.id}>
      <header className="column-head">
        {status == null ? null : <StatusMark category={status.category} />}
        <span className="column-name">{column.name}</span>
        <span className="column-count">{column.tasks.length}</span>
        <span className="grow" />
        <button type="button" className="icon-button small" aria-label={`New task in ${column.name}`} title="New task"
          onClick={() => send({ type: 'compose', status: column.id })}><PlusIcon /></button>
      </header>
      {ctx.composing === column.id ? <Composer chained={ctx.chained} send={send} /> : null}
      {column.tasks.map((task) => (
        <TaskCard key={task.id} task={task} agents={agents} cursor={ctx.cursor === task.id} dragging={ctx.dragging === task.id}
          offset={ctx.dragging === task.id ? ctx.offset : undefined} mark={mark?.card === task.id ? side(mark.after) : undefined} send={send} />
      ))}
    </section>
  )
}

/** The board: a column for each status, in the order of their categories. */
export function BoardView({ columns, agents, ctx, send }: Props) {
  return (
    <div className="columns">
      {columns.map((column) => <Column key={column.id} column={column} agents={agents} ctx={ctx} send={send} />)}
    </div>
  )
}
