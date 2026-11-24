// One comment thread as a card, and the form that writes to it. Collapsed it is the first message;
// open it is the whole thread with a reply box and Resolve (Google Docs, Figma).
import type { Thread } from './threads'

const shortTime = (at: number) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

type FormProps = { label: string; submit: string; onSubmit: (body: string) => void }

/** A textarea and its button. Enter with ⌘ or Ctrl sends. */
export function BodyForm({ label, submit, onSubmit }: FormProps) {
  const send = (form: HTMLFormElement) => {
    const value = new FormData(form).get('body')
    const body = typeof value === 'string' ? value.trim() : ''
    if (!body) return
    onSubmit(body)
    form.reset()
  }
  return (
    <form className="thread-card__form" onSubmit={(event) => { event.preventDefault(); send(event.currentTarget) }}>
      <label>{label}<textarea name="body" required onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send(event.currentTarget.form!) } }} /></label>
      <button type="submit">{submit}</button>
    </form>
  )
}

type Props = { thread: Thread; active: boolean; onActivate: () => void; onReply: (body: string) => void; onResolve: () => void }

export function ThreadCard({ thread, active, onActivate, onReply, onResolve }: Props) {
  const [first, ...replies] = thread.messages
  return (
    <article className="thread-card" data-active={active || undefined} data-resolved={thread.resolved || undefined} aria-label={`${thread.context.label} comment`}>
      <button type="button" className="thread-card__summary" aria-expanded={active} onClick={onActivate}>
        <small>{thread.context.label}{replies.length > 0 && ` · ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}</small>
        <span>{first?.body}</span>
      </button>
      {active && (
        <div className="thread-card__thread">
          {thread.targetMissing && <p className="thread-card__missing">Target missing</p>}
          <blockquote>{thread.context.excerpt}</blockquote>
          {thread.messages.map((message) => <p key={message.id}>{message.body}<time dateTime={new Date(message.created_at).toISOString()}>{shortTime(message.created_at)}</time></p>)}
          <BodyForm label="Reply" submit="Reply" onSubmit={onReply} />
          <button type="button" className="thread-card__resolve" onClick={onResolve}>{thread.resolved ? 'Reopen' : 'Resolve'}</button>
        </div>
      )}
    </article>
  )
}
