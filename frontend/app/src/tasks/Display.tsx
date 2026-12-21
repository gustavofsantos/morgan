import { Select } from '../ui/Select'
import type { Grouping, Ordering, TaskboardContext, TaskboardEvent, View } from './types'

type Send = (event: TaskboardEvent) => void

const VIEWS = [{ id: 'board', label: 'Board' }, { id: 'list', label: 'List' }] as const
const GROUPINGS = [{ id: 'status', label: 'Status' }, { id: 'assignee', label: 'Assignee' }, { id: 'priority', label: 'Priority' }] as const
const ORDERINGS = [{ id: 'manual', label: 'Manual' }, { id: 'priority', label: 'Priority' }, { id: 'updated', label: 'Last updated' }] as const

/** The Display popover: Board or List (⌘B), how the list groups, and how tasks are ordered. */
export function Display({ ctx, send }: { ctx: Pick<TaskboardContext, 'view' | 'grouping' | 'ordering'>; send: Send }) {
  return (
    <div className="display" role="dialog" aria-label="Display">
      <div className="display-row">
        <span>View</span>
        <Select<View> label="View" value={ctx.view} options={VIEWS} onChange={(view) => { if (view !== ctx.view) send({ type: 'toggleView' }) }} />
      </div>
      {ctx.view === 'list' ? (
        <div className="display-row">
          <span>Grouping</span>
          <Select<Grouping> label="Grouping" value={ctx.grouping} options={GROUPINGS} onChange={(grouping) => send({ type: 'group', grouping })} />
        </div>
      ) : null}
      <div className="display-row">
        <span>Ordering</span>
        <Select<Ordering> label="Ordering" value={ctx.ordering} options={ORDERINGS} onChange={(ordering) => send({ type: 'order', ordering })} />
      </div>
      <button type="button" className="display-link" onClick={() => send({ type: 'settings', open: true })}>Statuses and key prefix…</button>
    </div>
  )
}
