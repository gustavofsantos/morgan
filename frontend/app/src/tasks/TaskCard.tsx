import type { Agent, Task } from '@morgan/protocol'

import { useCardDrag } from './drag'
import { Avatar, PriorityMark, RunChip } from './marks'
import type { TaskboardEvent } from './types'

interface Props {
  task: Task
  agents: Agent[]
  /** The keys act on it. */
  cursor: boolean
  dragging: boolean
  /** How far the dragged task has followed the pointer. */
  offset?: { x: number; y: number }
  /** The line that shows where a dragged task would land, before or after this one. */
  mark?: 'before' | 'after'
  send: (event: TaskboardEvent) => void
}

/** A task in a column, as Linear draws it: its key and who has it, the title, then its priority and its agent's state. */
export function TaskCard({ task, agents, cursor, dragging, offset, mark, send }: Props) {
  const drag = useCardDrag(task.id, send, () => send({ type: 'cursor', id: task.id }))
  const classes = ['task-wrap', dragging ? 'dragging' : '', mark == null ? '' : `mark-${mark}`].filter(Boolean).join(' ')
  const follow = dragging && offset != null ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined
  return (
    <div className={classes} data-card={task.id} style={follow}>
      <button type="button" className={['task', cursor ? 'on' : '', dragging ? 'dragging' : ''].filter(Boolean).join(' ')}
        data-card={task.id} aria-label={`${task.key} ${task.title}`} {...drag}>
        <span className="task-top"><span className="task-key">{task.key}</span><span className="grow" /><Avatar assignee={task.assignee} agents={agents} /></span>
        <b className="task-title">{task.title}</b>
        {task.priority === 'none' && task.run == null ? null : (
          <span className="task-foot">
            {task.priority === 'none' ? null : <PriorityMark priority={task.priority} />}
            <RunChip run={task.run} />
          </span>
        )}
      </button>
    </div>
  )
}
