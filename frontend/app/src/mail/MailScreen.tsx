import { useSelector } from '@xstate/react'

import { PlusIcon, SettingsIcon } from '../ui/icons'
import { TopBar } from '../ui/TopBar'
import { AgentSettings } from './AgentSettings'
import { NewThread } from './Composer'
import { List } from './List'
import type { MailActor, MailContext } from './machine'
import { listed } from './machine'
import { Thread } from './Thread'
import { agentOf, needsCount } from './views'

interface Props {
  actor: MailActor
  /** Mailboxes whose agent is running now. */
  busy: ReadonlySet<string>
  sidebar: boolean
  onShowSidebar: () => void
  onFind: () => void
}

/** The count beside the first tab: what needs you in the Inbox, the open threads in a mailbox. */
function countOf(context: MailContext): number {
  const { view, threads } = context
  if (view.kind === 'inbox') return needsCount(threads)
  return threads.filter((one) => one.thread.agentId === view.agent && one.thread.resolvedAt == null).length
}

/** The right side: an agent's settings, a new thread, the open thread, or a hint. */
function Pane({ context, actor, busy }: { context: MailContext; actor: MailActor; busy: ReadonlySet<string> }) {
  const { view, editing, composing, content, agents } = context
  const agent = view.kind === 'agent' ? agentOf(agents, view.agent) : null
  if (editing != null) {
    const editingAgent = editing === 'new' ? null : agentOf(agents, editing)
    return (
      <main className="mail-pane">
        <AgentSettings key={editing} agent={editingAgent} running={editingAgent != null && busy.has(editingAgent.id)}
          check={context.check} onAct={(job) => actor.send({ type: 'act', job })}
          onTest={(draft) => actor.send({ type: 'test', draft })} onClose={() => actor.send({ type: 'closeEdit' })} />
      </main>
    )
  }
  if (composing && agent != null) {
    return (
      <main className="mail-pane"><div className="mail-thread">
        <NewThread mailbox={agent.mailbox} onCancel={() => actor.send({ type: 'compose', on: false })}
          onSend={(subject, body) => actor.send({ type: 'act', job: { do: 'start', subject, body } })} />
      </div></main>
    )
  }
  if (content != null) {
    return <Thread content={content} agents={agents} forwarding={context.forwarding}
      onForwarding={(on) => actor.send({ type: 'forwarding', on })} onAct={(job) => actor.send({ type: 'act', job })} />
  }
  return <main className="mail-pane"><p className="mail-hint">{agents.length === 0 ? 'Add an agent to start a mailbox.' : 'Pick a thread.'}</p></main>
}

/** Inbox and the mailboxes (design V3, 2.1 to 4.2): the list of threads on the left, the thread on the right. */
export function MailScreen({ actor, busy, sidebar, onShowSidebar, onFind }: Props) {
  const context = useSelector(actor, (snapshot) => snapshot.context)
  const { view, agents } = context
  const agent = view.kind === 'agent' ? agentOf(agents, view.agent) : null
  const right = agent == null ? null : (
    <>
      <button type="button" className="btn" onClick={() => actor.send({ type: 'compose', on: true })}><PlusIcon />New thread</button>
      <button type="button" className="icon-button" aria-label="Agent settings" title="Agent settings" onClick={() => actor.send({ type: 'edit', agent: agent.id })}><SettingsIcon /></button>
    </>
  )
  return (
    <>
      <TopBar sidebar={sidebar} onShowSidebar={onShowSidebar} onFind={onFind} right={right}>
        <span className="top-title">{agent == null ? 'Inbox' : `#${agent.mailbox}`}</span>
        {agent == null ? null : <span className="mail-status"><span className={busy.has(agent.id) ? 'busy-dot' : 'idle-dot'} aria-hidden="true" /><span className="mail-status-text">{agent.name} · {busy.has(agent.id) ? 'running' : 'idle'}</span></span>}
      </TopBar>
      <div className={sidebar ? 'mail' : 'mail wide'}>
        <List view={view} threads={listed(context)} count={countOf(context)} open={context.thread} loaded={context.loaded}
          onTab={(tab) => actor.send({ type: 'tab', tab })} onPick={(thread) => actor.send({ type: 'pick', thread })} />
        <Pane context={context} actor={actor} busy={busy} />
      </div>
    </>
  )
}
