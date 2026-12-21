import type { Agent, Board, Task, ThreadContent } from '@morgan/protocol'

import { CloseIcon, LinkIcon, NoteIcon, TrashIcon } from '../ui/icons'
import { Comments } from './Comments'
import { Description } from './Description'
import { day, lifeLine } from './life'
import { agentOf, assigneeName, PRIORITY_NAMES } from './logic'
import { Avatar, PriorityMark, StatusMark } from './marks'
import { TaskAgent } from './TaskAgent'
import type { Picker, TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

interface Props {
  task: Task
  board: Board
  agents: Agent[]
  thread: ThreadContent | null
  /** The task is held for Undo before it goes to its agent. */
  held: boolean
  send: Send
  onCopy?: (address: string) => void
  now?: number
  /** The menu is hidden, so the page starts at the window's edge. */
  wide?: boolean
}

/** The title, written in place: Enter or leaving it keeps what was written. */
function Title({ value, onDone }: { value: string; onDone: (text: string) => void }) {
  return (
    <textarea className="task-page-title" aria-label="Title" defaultValue={value} placeholder="Task title" rows={1}
      onBlur={(event) => { if (event.currentTarget.value.trim() !== '' && event.currentTarget.value !== value) onDone(event.currentTarget.value) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      }} />
  )
}

interface PropertyProps { name: string; keyName: string; picker: Picker; value: string; mark: React.ReactNode; task: Task; send: Send }

function Property({ name, keyName, picker, value, mark, task, send }: PropertyProps) {
  return (
    <div className="prop">
      <span className="prop-name">{name}</span>
      <button type="button" className="prop-value" aria-label={`${name}: ${value}`} title={`${name} (${keyName})`}
        onClick={() => send({ type: 'pick', picker, id: task.id })}>{mark}{value}</button>
    </div>
  )
}

function Properties({ task, board, agents, send, now }: Omit<Props, 'thread' | 'held' | 'onCopy'>) {
  const status = board.statuses.find((known) => known.id === task.status)
  return (
    <aside className="task-props" aria-label="Properties">
      <Property name="Status" keyName="S" picker="status" task={task} send={send} value={status?.name ?? task.status}
        mark={status == null ? null : <StatusMark category={status.category} />} />
      <Property name="Priority" keyName="P" picker="priority" task={task} send={send} value={PRIORITY_NAMES[task.priority]}
        mark={<PriorityMark priority={task.priority} />} />
      <Property name="Assignee" keyName="A" picker="assignee" task={task} send={send} value={assigneeName(agents, task.assignee)}
        mark={<Avatar assignee={task.assignee} agents={agents} />} />
      <p className="task-life">Created {day(task.createdAt)}<br />{lifeLine(task, board, now)}</p>
    </aside>
  )
}

/** A task's own page, over the board: title and description on the left, its agent's thread under them, properties on the right. */
export function TaskPage({ task, board, agents, thread, held, send, onCopy, now, wide = false }: Props) {
  const agent = agentOf(agents, task.assignee)
  return (
    <div className={wide ? 'task-page-scrim wide' : 'task-page-scrim'} onPointerDown={(event) => { if (event.target === event.currentTarget) send({ type: 'closeTask' }) }}>
      <article className="task-page" role="dialog" aria-label={`${task.key} ${task.title}`}>
        <header className="task-page-head">
          <span className="crumb">{board.title}</span><span className="crumb-sep">›</span><span className="task-key">{task.key}</span>
          <span className="grow" />
          {task.fromNote == null ? null : (
            <button type="button" className="icon-button small" aria-label="Copy the address of the note it came from" title="From a note"
              onClick={() => onCopy?.(`morgan://note/${task.fromNote}`)}><NoteIcon /></button>
          )}
          <button type="button" className="icon-button small" aria-label="Copy task address" title="Copy address" onClick={() => onCopy?.(task.address)}><LinkIcon /></button>
          <button type="button" className="icon-button small" aria-label="Delete task" title="Delete" onClick={() => send({ type: 'remove', id: task.id })}><TrashIcon /></button>
          <button type="button" className="icon-button small" aria-label="Close" title="Close (Esc)" onClick={() => send({ type: 'closeTask' })}><CloseIcon /></button>
        </header>
        <div className="task-page-body">
          <div className="task-main">
            <Title key={`t${task.title}`} value={task.title} onDone={(title) => send({ type: 'edit', id: task.id, patch: { title } })} />
            <Description key={`d${task.description}`} value={task.description}
              onDone={(description) => send({ type: 'edit', id: task.id, patch: { description } })} />
            {agent == null ? null : <TaskAgent task={task} agent={agent} thread={thread} held={held} send={send} />}
            <Comments key={task.id} comments={task.comments} send={send} />
          </div>
          <Properties task={task} board={board} agents={agents} send={send} now={now} />
        </div>
      </article>
    </div>
  )
}
