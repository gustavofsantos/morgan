import type { Agent, Message, ThreadContent } from '@morgan/protocol'

import { Markdown } from '../markdown/Markdown'
import { CaretRightIcon, ForwardIcon, ReopenIcon, ResolveIcon } from '../ui/icons'
import { Composer, Forward } from './Composer'
import type { Job } from './jobs'
import { RequestCard } from './RequestCard'
import { timeline } from './request-view'
import { sender, stamp } from './views'

interface Props {
  content: ThreadContent
  agents: Agent[]
  forwarding: boolean
  onForwarding: (on: boolean) => void
  onAct: (job: Job) => void
}

export function Bubble({ message, mailbox }: { message: Message; mailbox: string }) {
  const who = sender(message.author)
  return (
    <article className="mail-message" aria-label={`${who}, ${stamp(message.createdAt)}`}>
      <header>
        <span className={message.author.kind === 'person' ? 'mail-avatar you' : 'mail-avatar'} aria-hidden="true">{who.slice(0, 1).toUpperCase()}</span>
        <span className="grow"><b>{who}</b><br /><span className="mail-to">{message.author.kind === 'person' ? `to #${mailbox}` : `#${mailbox} · to you`}</span></span>
        <span className="keys">{stamp(message.createdAt)}</span>
      </header>
      <div className="mail-body"><Markdown text={message.body} color="white" heading="" /></div>
    </article>
  )
}

/** The thread it was forwarded from, folded: it went along to the agent. */
function Earlier({ content }: { content: ThreadContent }) {
  const count = content.messages.length
  return (
    <details className="mail-earlier">
      <summary><CaretRightIcon />Forwarded from #{content.mailbox} · {content.thread.subject} · {count} {count === 1 ? 'message' : 'messages'}</summary>
      {content.messages.map((message) => <Bubble key={message.id} message={message} mailbox={content.mailbox} />)}
    </details>
  )
}

/** The thread on the right: Forward and Resolve on top, the messages, then the reply box or the forward box. */
export function Thread({ content, agents, forwarding, onForwarding, onAct }: Props) {
  const { thread, mailbox, messages, forwarded, requests } = content
  const resolved = thread.resolvedAt != null
  const agent = agents.find((one) => one.id === thread.agentId)
  return (
    <main className="mail-pane" aria-label={thread.subject}>
      <div className="mail-tools">
        <button type="button" className="icon-button" aria-label="Forward (F)" title="Forward (F)" onClick={() => onForwarding(true)}><ForwardIcon /></button>
        <button type="button" className="icon-button" aria-label={resolved ? 'Reopen (R)' : 'Mark as resolved (R)'} title={resolved ? 'Reopen (R)' : 'Mark as resolved (R)'}
          onClick={() => onAct({ do: 'resolve', resolved: !resolved })}>{resolved ? <ReopenIcon /> : <ResolveIcon />}</button>
        <span className="grow" />
        <span className="keys">F · R</span>
      </div>
      <div className="mail-thread">
        <h1>{thread.subject}</h1>
        <div className="mail-tags">
          <span className="tg">#{mailbox}</span>
          {thread.key == null ? null : <span className="tg mono" title="Key outside Morgan">{thread.key}</span>}
          {resolved ? <span className="tg">Resolved</span> : null}
        </div>
        {forwarded == null ? null : <Earlier content={forwarded} />}
        {timeline(messages, requests).map((entry) => (entry.kind === 'message'
          ? <Bubble key={entry.message.id} message={entry.message} mailbox={mailbox} />
          : <RequestCard key={entry.request.id} request={entry.request} onAct={onAct} />))}
        {forwarding
          ? <Forward agents={agents.filter((one) => one.id !== thread.agentId)} onCancel={() => onForwarding(false)}
            onSend={(to, note) => onAct({ do: 'forward', agent: to, note })} />
          : <Composer key={thread.id} placeholder={`Reply to ${agent?.name ?? `#${mailbox}`}…`} onSend={(body) => onAct({ do: 'reply', body })} />}
      </div>
    </main>
  )
}
