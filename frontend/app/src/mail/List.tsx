import type { ThreadSummary } from '@morgan/protocol'

import type { View } from './views'
import { groups, preview, sender, stamp } from './views'

interface Props {
  view: View
  threads: ThreadSummary[]
  /** The count beside the first tab: threads waiting on you, or open ones. */
  count: number
  open: string | null
  loaded: boolean
  onTab: (tab: View['tab']) => void
  onPick: (thread: string) => void
}

const TABS = { inbox: [['needs', 'Needs you'], ['all', 'All']], agent: [['open', 'Open'], ['all', 'All']] } as const

function Tabs({ view, count, onTab }: Pick<Props, 'view' | 'count' | 'onTab'>) {
  return (
    <div className="mail-tabs" role="tablist">
      {TABS[view.kind].map(([tab, label], index) => (
        <button key={tab} type="button" role="tab" aria-selected={view.tab === tab} className={view.tab === tab ? 'on' : ''}
          onClick={() => onTab(tab)}>
          {label}{index === 0 && count > 0 ? <i>{count}</i> : null}
        </button>
      ))}
    </div>
  )
}

function Row({ one, inbox, open, onPick }: { one: ThreadSummary; inbox: boolean; open: boolean; onPick: (id: string) => void }) {
  const who = sender(one.last.author)
  const classes = ['mail-row', open ? 'on' : '', one.needsYou ? '' : 'read'].join(' ').trim()
  return (
    <button type="button" className={classes} aria-current={open ? 'true' : undefined} onClick={() => onPick(one.thread.id)}>
      <span className="mail-l1">
        {one.needsYou ? <span className="busy-dot" role="img" aria-label="Needs you" /> : null}
        <span className="grow">{inbox ? `${who} · #${one.mailbox}` : who}</span>
        <span className="keys">{stamp(one.last.createdAt)}</span>
      </span>
      <span className="mail-subject">{one.thread.subject}</span>
      <span className="mail-preview">
        {one.parked > 0 ? <span className="mail-approve">Approve{one.parked > 1 ? ` · ${one.parked}` : ''}</span> : null}
        {one.thread.key == null ? null : <span className="mail-key">{one.thread.key}</span>}
        {preview(one.last.body)}
      </span>
    </button>
  )
}

const EMPTY = { needs: 'Nothing needs you.', all: 'No threads yet.', open: 'No open threads.' } as const

/** The list pane: tabs, then the threads; All groups them by day. */
export function List({ view, threads, count, open, loaded, onTab, onPick }: Props) {
  const inbox = view.kind === 'inbox'
  const row = (one: ThreadSummary) => <Row key={one.thread.id} one={one} inbox={inbox} open={one.thread.id === open} onPick={onPick} />
  return (
    <section className="mail-list" aria-label="Threads">
      <Tabs view={view} count={count} onTab={onTab} />
      {loaded && threads.length === 0 ? <p className="mail-empty">{EMPTY[view.tab]}</p> : null}
      {view.tab === 'all'
        ? groups(threads).map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            <div className="mail-day">{group.label}</div>
            {group.threads.map(row)}
          </div>
        ))
        : threads.map(row)}
    </section>
  )
}
