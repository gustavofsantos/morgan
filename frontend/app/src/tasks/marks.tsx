import type { Agent, Assignee, Priority, RunState, StatusCategory } from '@morgan/protocol'

import {
  FailedIcon, MoreIcon, NeedsYouIcon, PriorityHighIcon, PriorityLowIcon, PriorityMediumIcon, PriorityUrgentIcon, QueuedIcon, ReviewIcon,
  StatusBacklogIcon, StatusCanceledIcon, StatusCompletedIcon, StatusStartedIcon, StatusUnstartedIcon, WorkingIcon,
} from '../ui/icons'
import { agentOf, assigneeName, PRIORITY_NAMES } from './logic'

const STATUS_ICONS: Record<StatusCategory, () => React.JSX.Element> = {
  backlog: StatusBacklogIcon, unstarted: StatusUnstartedIcon, started: StatusStartedIcon, completed: StatusCompletedIcon, canceled: StatusCanceledIcon,
}

/** A status's mark, by its category, as Linear draws them: dashed, empty, half, done, crossed out. */
export function StatusMark({ category }: { category: StatusCategory }) {
  const Mark = STATUS_ICONS[category]
  return <span className={`status-mark ${category}`} aria-hidden="true"><Mark /></span>
}

const PRIORITY_ICONS: Record<Priority, () => React.JSX.Element> = {
  none: MoreIcon, urgent: PriorityUrgentIcon, high: PriorityHighIcon, medium: PriorityMediumIcon, low: PriorityLowIcon,
}

export function PriorityMark({ priority }: { priority: Priority }) {
  const Mark = PRIORITY_ICONS[priority]
  return <span className={`priority-mark ${priority}`} title={PRIORITY_NAMES[priority]}><Mark /></span>
}

/** One or two letters for a round avatar. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase()

/** Who has the task: you, an agent (a rounded square, like the mailbox's), or nobody (a dashed ring). */
export function Avatar({ assignee, agents }: { assignee: Assignee | null; agents: Agent[] }) {
  const name = assigneeName(agents, assignee)
  if (assignee == null) return <span className="avatar none" title={name} aria-label={name} />
  const agent = agentOf(agents, assignee)
  const kind = assignee.kind === 'person' ? 'person' : 'agent'
  return <span className={`avatar ${kind}`} title={name} aria-label={name}>{initials(agent?.name ?? (kind === 'person' ? 'You' : '?'))}</span>
}

const RUNS: Record<RunState, { label: string; icon: () => React.JSX.Element }> = {
  queued: { label: 'Queued', icon: QueuedIcon },
  working: { label: 'Working', icon: WorkingIcon },
  needsYou: { label: 'Needs you', icon: NeedsYouIcon },
  review: { label: 'Ready for review', icon: ReviewIcon },
  failed: { label: 'Run failed', icon: FailedIcon },
}

/** Where the agent of the task stands, on the card and the row. */
export function RunChip({ run }: { run: RunState | null }) {
  if (run == null) return null
  const { label, icon: Icon } = RUNS[run]
  return <span className={`run ${run}`}><Icon />{label}</span>
}

export const runLabel = (run: RunState) => RUNS[run].label
