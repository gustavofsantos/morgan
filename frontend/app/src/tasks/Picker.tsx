import type { Agent, Assignee, Board, Priority, Task } from '@morgan/protocol'
import { useState } from 'react'

import { CheckIcon } from '../ui/icons'
import { PRIORITIES, PRIORITY_NAMES } from './logic'
import { Avatar, PriorityMark, StatusMark } from './marks'
import type { Picker as Kind, TaskboardEvent } from './types'

interface Option { id: string; label: string; mark: React.ReactNode }

interface Props {
  kind: Kind
  task: Task
  board: Board
  agents: Agent[]
  send: (event: TaskboardEvent) => void
}

const TITLES: Record<Kind, string> = { status: 'Change status', priority: 'Change priority', assignee: 'Assign to' }

const assigneeOf = (id: string): Assignee | null => {
  if (id === 'none') return null
  if (id === 'person') return { kind: 'person' }
  return { kind: 'agent', id }
}

const NAMES: Record<string, string> = { none: 'No assignee', person: 'You' }

const currentOf = (kind: Kind, task: Task) => {
  if (kind === 'status') return task.status
  if (kind === 'priority') return task.priority
  return task.assignee?.kind === 'agent' ? task.assignee.id : task.assignee?.kind ?? 'none'
}

function optionsOf({ kind, board, agents }: Pick<Props, 'kind' | 'board' | 'agents'>): Option[] {
  if (kind === 'status') return board.statuses.map((status) => ({ id: status.id, label: status.name, mark: <StatusMark category={status.category} /> }))
  if (kind === 'priority') return PRIORITIES.map((priority) => ({ id: priority, label: PRIORITY_NAMES[priority], mark: <PriorityMark priority={priority} /> }))
  return ['none', 'person', ...agents.map((agent) => agent.id)].map((id) => {
    const assignee = assigneeOf(id)
    const agent = agents.find((known) => known.id === id)
    const label = agent == null ? NAMES[id] : `${agent.name} · #${agent.mailbox}`
    return { id, label, mark: <Avatar assignee={assignee} agents={agents} /> }
  })
}

function chosen(kind: Kind, task: Task, id: string): TaskboardEvent {
  if (kind === 'status') return { type: 'setStatus', id: task.id, status: id }
  if (kind === 'priority') return { type: 'setPriority', id: task.id, priority: id as Priority }
  return { type: 'setAssignee', id: task.id, assignee: assigneeOf(id) }
}

/**
 * The menu S, P and A open on a task, as Linear's: a filter on top, the choices under it, ↑↓ and Enter, or
 * the digit of a choice; Esc closes. Giving the task to an agent sends it to the agent's mailbox after Undo.
 */
export function Picker({ kind, task, board, agents, send }: Props) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const options = optionsOf({ kind, board, agents }).filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()))
  const current = currentOf(kind, task)
  const pick = (option: Option | undefined) => { if (option != null) send(chosen(kind, task, option.id)) }
  const onKey = (event: React.KeyboardEvent) => {
    const digit = Number(event.key)
    if (event.key === 'Escape') send({ type: 'closePicker' })
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setIndex((at) => Math.max(0, Math.min(options.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))))
    else if (event.key === 'Enter') pick(options[index])
    else if (query === '' && Number.isInteger(digit) && digit >= 1) pick(options[digit - 1])
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div className="picker-scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) send({ type: 'closePicker' }) }}>
      <div className="picker" role="dialog" aria-label={TITLES[kind]} onKeyDown={onKey}>
        <div className="picker-head"><span className="picker-key">{task.key}</span><span className="picker-title">{task.title}</span></div>
        <input className="picker-filter" autoFocus aria-label={TITLES[kind]} placeholder={`${TITLES[kind]}…`} value={query}
          onChange={(event) => { setQuery(event.currentTarget.value); setIndex(0) }} />
        <div className="picker-list" role="listbox" aria-label={TITLES[kind]}>
          {options.map((option, at) => (
            <button type="button" key={option.id} role="option" aria-selected={at === index} className={at === index ? 'on' : undefined}
              tabIndex={-1} onPointerEnter={() => setIndex(at)} onClick={() => pick(option)}>
              {option.mark}<span className="grow">{option.label}</span>
              {option.id === current ? <CheckIcon /> : null}
              {at < 9 ? <kbd>{at + 1}</kbd> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
