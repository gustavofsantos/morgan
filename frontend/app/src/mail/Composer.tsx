import type { Agent } from '@morgan/protocol'
import type { FormEvent, KeyboardEvent } from 'react'
import { useState } from 'react'

import { Select } from '../ui/Select'
import { ForwardIcon, SendIcon } from '../ui/icons'
import { valueOf } from './views'

/** ⌘↵ sends the form the textarea is in; Esc, where given, gives up. */
function keys(onEscape?: () => void) {
  return (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
    if (event.key === 'Escape' && onEscape != null) onEscape()
  }
}

const textOf = (event: FormEvent<HTMLFormElement>, name: string) =>
  valueOf(new FormData(event.currentTarget), name).trim()

/** The reply box under a thread. */
export function Composer({ placeholder, onSend }: { placeholder: string; onSend: (body: string) => void }) {
  return (
    <form className="mail-compose" aria-label="Reply"
      onSubmit={(event) => {
        event.preventDefault()
        const body = textOf(event, 'body')
        if (body === '') return
        onSend(body)
        event.currentTarget.reset()
      }}>
      <textarea name="body" aria-label="Reply" placeholder={placeholder} rows={3} onKeyDown={keys()} />
      <div className="mail-compose-row">
        <button type="submit" className="btn dark"><SendIcon />Send</button>
        <span className="grow" />
        <span className="keys">⌘↵ send</span>
      </div>
    </form>
  )
}

/** A new thread in the mailbox on screen: a subject and the first message. */
export function NewThread({ mailbox, onSend, onCancel }: { mailbox: string; onSend: (subject: string, body: string) => void; onCancel: () => void }) {
  return (
    <form className="mail-compose wide" aria-label="New thread"
      onSubmit={(event) => {
        event.preventDefault()
        const subject = textOf(event, 'subject')
        const body = textOf(event, 'body')
        if (body !== '') onSend(subject, body)
      }}>
      <input name="subject" aria-label="Subject" placeholder="Subject" autoFocus onKeyDown={keys(onCancel)} />
      <textarea name="body" aria-label="Message" placeholder={`Write to #${mailbox}…`} rows={6} onKeyDown={keys(onCancel)} />
      <div className="mail-compose-row">
        <button type="submit" className="btn dark"><SendIcon />Send</button>
        <button type="button" className="btn" onClick={onCancel}>Discard</button>
        <span className="grow" />
        <span className="keys">⌘↵ send · Esc discard</span>
      </div>
    </form>
  )
}

/** The forward box opens at the end of the thread: bring it whole onto the screen. */
const intoView = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' })

interface ForwardProps { agents: Agent[]; onSend: (agent: string, note: string) => void; onCancel: () => void }

/** "Forward to": another mailbox gets a new thread that carries this one, with a note first. */
export function Forward({ agents, onSend, onCancel }: ForwardProps) {
  const [to, setTo] = useState(agents[0]?.id ?? '')
  const options = agents.map((agent) => ({ id: agent.id, label: `#${agent.mailbox} · ${agent.name}` }))
  return (
    <form className="mail-compose forward" aria-label="Forward" ref={intoView}
      onSubmit={(event) => {
        event.preventDefault()
        if (to !== '') onSend(to, textOf(event, 'note'))
      }}>
      <div className="mail-compose-row muted"><ForwardIcon />Forward to
        {options.length === 0 ? <span>no other mailbox yet</span> : <Select label="Forward to" value={to} options={options} onChange={setTo} />}
      </div>
      <textarea name="note" aria-label="Note" placeholder="Add a note…" rows={2} autoFocus onKeyDown={keys(onCancel)} />
      <span className="mail-cap">The thread and its messages go along.</span>
      <div className="mail-compose-row">
        <button type="submit" className="btn dark" disabled={to === ''}><SendIcon />Send</button>
        <button type="button" className="btn" onClick={onCancel}>Discard</button>
        <span className="grow" />
        <span className="keys">⌘↵ send · Esc discard</span>
      </div>
    </form>
  )
}
