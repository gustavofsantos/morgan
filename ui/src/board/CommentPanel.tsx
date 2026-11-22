import { useActorRef, useSelector } from '@xstate/react'
import { useElementBinding } from './elementBinding'
import { addThread, commentMachine, readThreads, replyThread, resolveThread, type Anchor, type ThreadContext, type ThreadDraft } from './threads'
import type { ContentDoc } from './content'
import type { BoardReplicas } from './replicas'

type Props = { content: ContentDoc; contentId: string; title: string; replicas: BoardReplicas; initialDraft?: ThreadDraft | null }

export function Comments({ content, contentId, title, replicas, initialDraft }: Props) {
  const actor = useActorRef(commentMachine)
  const snapshot = useSelector(actor, (state) => state)
  const open = !snapshot.matches('closed')
  const threads = readThreads(content)
  const current = threads.find((thread) => thread.id === snapshot.context.id)
  const bind = useElementBinding(() => {
    const subscription = actor.subscribe((state) => window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: state.matches('thread') ? state.context.id : null })))
    const onEscape = () => actor.send({ type: 'ESCAPE' })
    const onSelect = () => actor.send({ type: 'SELECT' })
    const onThread = (event: Event) => actor.send({ type: 'THREAD', id: (event as CustomEvent<string>).detail })
    const onCompose = (event: Event) => {
      const detail = (event as CustomEvent<{ anchor: Anchor; context: ThreadContext }>).detail
      actor.send({ type: 'COMPOSE', ...detail })
    }
    window.addEventListener('morgan-comment-escape', onEscape)
    window.addEventListener('morgan-comment-select', onSelect)
    window.addEventListener('morgan-comment-thread', onThread)
    window.addEventListener('morgan-comment-compose', onCompose)
    if (initialDraft) actor.send({ type: 'COMPOSE', ...initialDraft })
    return () => { subscription.unsubscribe(); window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: null })); window.removeEventListener('morgan-comment-escape', onEscape); window.removeEventListener('morgan-comment-select', onSelect); window.removeEventListener('morgan-comment-thread', onThread); window.removeEventListener('morgan-comment-compose', onCompose) }
  })
  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const value = new FormData(form).get('body')
    const body = typeof value === 'string' ? value.trim() : ''
    if (!body) return
    if (snapshot.matches('composing') && snapshot.context.anchor && snapshot.context.captured) {
      let id = ''
      const { anchor, captured } = snapshot.context
      replicas.changeContent(contentId, (doc) => { id = addThread(doc, anchor, captured, body) })
      actor.send({ type: 'THREAD', id })
    } else if (current) replicas.changeContent(contentId, (doc) => replyThread(doc, current.id, body))
    form.reset()
  }
  const composeDocument = () => actor.send({ type: 'COMPOSE', anchor: { document: contentId }, context: { label: 'Document', location: title, excerpt: title } })
  return <div ref={bind} className="comments-control" data-comment-open={open || undefined} data-comment-selecting={snapshot.matches('selecting') || undefined}>
    <button type="button" className="focus-panel__comments" onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}>Comments · {threads.filter((thread) => !thread.resolved).length}</button>
    {open && <aside className="comment-panel" aria-label="Comments">
      <header><strong>Comments</strong><button type="button" aria-label="Close comments" onClick={() => actor.send({ type: 'CLOSE' })}>×</button></header>
      {snapshot.matches('idle') && <><button type="button" onClick={composeDocument}>Comment on the whole document</button><button type="button" onClick={() => actor.send({ type: 'SELECT' })}>Select a target</button><button type="button" onClick={() => actor.send({ type: 'TOGGLE_RESOLVED' })}>{snapshot.context.showResolved ? 'Hide resolved' : 'Show resolved'}</button>{threads.filter((thread) => !thread.resolved || snapshot.context.showResolved).map((thread) => <button type="button" key={thread.id} onClick={() => actor.send({ type: 'THREAD', id: thread.id })}>{thread.context.label} · {thread.messages[0]?.body}</button>)}</>}
      {snapshot.matches('selecting') && <p>Click the title or a block, or select text to comment.</p>}
      {snapshot.matches('composing') && <><p>{snapshot.context.captured?.label} · {snapshot.context.captured?.excerpt}</p><form onSubmit={submit}><label>Comment<textarea name="body" required /></label><button type="submit">Post comment</button></form></>}
      {snapshot.matches('thread') && current && <><button type="button" onClick={() => actor.send({ type: 'ESCAPE' })}>Back</button><p>{current.context.label} · {current.context.location}</p>{current.targetMissing && <p className="comment-panel__missing">Target missing</p>}<blockquote>{current.context.excerpt}</blockquote>{current.messages.map((message) => <p key={message.id}>{message.body}</p>)}<button type="button" onClick={() => replicas.changeContent(contentId, (doc) => resolveThread(doc, current.id, !current.resolved))}>{current.resolved ? 'Reopen' : 'Resolve'}</button><form onSubmit={submit}><label>Reply<textarea name="body" required /></label><button type="submit">Reply</button></form></>}
    </aside>}
  </div>
}
