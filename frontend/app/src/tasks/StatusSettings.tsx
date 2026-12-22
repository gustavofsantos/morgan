import type { Board, Status, StatusCategory } from '@morgan/protocol'

import { ArrowDownIcon, ArrowUpIcon, CloseIcon, PlusIcon, TrashIcon } from '../ui/icons'
import { Field } from './Field'
import { StatusMark } from './marks'
import type { TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

const NEW_STATUS = 'New status'

const CATEGORIES: { id: StatusCategory; name: string }[] = [
  { id: 'backlog', name: 'Backlog' }, { id: 'unstarted', name: 'Unstarted' }, { id: 'started', name: 'Started' },
  { id: 'completed', name: 'Completed' }, { id: 'canceled', name: 'Canceled' },
]

/** Where a removed status's tasks go: the first other status of its category. */
const heir = (board: Board, status: Status) => board.statuses.find((known) => known.category === status.category && known.id !== status.id)?.id ?? null

function Row({ board, status, send }: { board: Board; status: Status; send: Send }) {
  const same = board.statuses.filter((known) => known.category === status.category)
  const at = same.indexOf(status)
  return (
    <li className="status-row">
      <StatusMark category={status.category} />
      <Field key={status.name} label={`Name of ${status.name}`} value={status.name} fresh={status.name === NEW_STATUS} onDone={(name) => send({ type: 'renameStatus', status: status.id, name })} onCancel={() => {}} />
      <button type="button" className="icon-button small" aria-label={`Move ${status.name} up`} disabled={at === 0}
        onClick={() => send({ type: 'moveStatus', status: status.id, by: -1 })}><ArrowUpIcon /></button>
      <button type="button" className="icon-button small" aria-label={`Move ${status.name} down`} disabled={at === same.length - 1}
        onClick={() => send({ type: 'moveStatus', status: status.id, by: 1 })}><ArrowDownIcon /></button>
      <button type="button" className="icon-button small" aria-label={`Delete ${status.name}`} disabled={same.length === 1}
        title={same.length === 1 ? 'A category keeps one status at least' : 'Its tasks go to the next status of its category'}
        onClick={() => send({ type: 'removeStatus', status: status.id, to: heir(board, status) })}><TrashIcon /></button>
    </li>
  )
}

function Category({ board, category, send }: { board: Board; category: (typeof CATEGORIES)[number]; send: Send }) {
  return (
    <section className="status-category" aria-label={category.name}>
      <header><span>{category.name}</span><span className="grow" />
        {category.id === 'canceled' ? null : (
          <button type="button" className="icon-button small" aria-label={`Add a status to ${category.name}`}
            onClick={() => send({ type: 'addStatus', name: NEW_STATUS, category: category.id })}><PlusIcon /></button>
        )}
      </header>
      <ul>{board.statuses.filter((status) => status.category === category.id).map((status) => <Row key={status.id} board={board} status={status} send={send} />)}</ul>
    </section>
  )
}

/** The board's statuses, by Linear's five categories, and the prefix of its task keys. */
export function StatusSettings({ board, send }: { board: Board; send: Send }) {
  return (
    <div className="picker-scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) send({ type: 'settings', open: false }) }}>
      <div className="status-settings" role="dialog" aria-label="Statuses"
        onKeyDown={(event) => { if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement)) send({ type: 'settings', open: false }) }}>
        <header className="status-settings-head"><b>Statuses</b><span className="grow" />
          <button type="button" className="icon-button small" aria-label="Close" onClick={() => send({ type: 'settings', open: false })}><CloseIcon /></button>
        </header>
        <div className="prefix-row"><span>Key prefix</span>
          <Field key={board.prefix} label="Key prefix" value={board.prefix} onDone={(prefix) => send({ type: 'prefix', prefix })} onCancel={() => {}} />
        </div>
        {CATEGORIES.map((category) => <Category key={category.id} board={board} category={category} send={send} />)}
      </div>
    </div>
  )
}
