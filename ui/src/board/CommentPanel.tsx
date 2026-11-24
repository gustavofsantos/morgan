import { useActorRef, useSelector } from '@xstate/react'
import { useElementBinding } from './elementBinding'
import { addThread, commentMachine, readThreads, replyThread, resolveThread, wholeDraft, type Anchor, type Thread, type ThreadContext, type ThreadDraft } from './threads'
import { postitText, type ContentDoc } from './content'
import type { BoardReplicas } from './replicas'

type Props = {
  content: ContentDoc; contentId: string; title: string; replicas: BoardReplicas; initialDraft?: ThreadDraft | null
  /** A note, not a document: no blocks to pick, and no button of its own (the host opens and closes it). */
  note?: boolean
  openOnMount?: boolean
  onClose?: () => void
}

type CommentActor = ReturnType<typeof useActorRef<typeof commentMachine>>
type BindOptions = { initialDraft?: ThreadDraft | null | undefined; openOnMount?: boolean | undefined; onClose?: (() => void) | undefined }

/** Routes the board's comment events (select, thread, compose, escape) to the panel's machine until stopped. */
function bindComments(actor: CommentActor, { initialDraft, openOnMount, onClose }: BindOptions): () => void {
  const subscription = actor.subscribe((state) => {
    window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: state.matches('thread') ? state.context.id : null }))
    if (state.matches('closed')) onClose?.()
  })
  const listeners: Record<string, (event: Event) => void> = {
    'morgan-comment-escape': () => actor.send({ type: 'ESCAPE' }),
    'morgan-comment-select': () => actor.send({ type: 'SELECT' }),
    'morgan-comment-thread': (event) => actor.send({ type: 'THREAD', id: (event as CustomEvent<string>).detail }),
    'morgan-comment-compose': (event) => actor.send({ type: 'COMPOSE', ...(event as CustomEvent<{ anchor: Anchor; context: ThreadContext }>).detail }),
  }
  for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener)
  if (openOnMount) actor.send({ type: 'OPEN' })
  if (initialDraft) actor.send({ type: 'COMPOSE', ...initialDraft })
  return () => {
    subscription.unsubscribe()
    window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: null }))
    for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener)
  }
}

type IdleProps = { actor: CommentActor; threads: Thread[]; showResolved: boolean; note: boolean; compose: () => void }

/** The thread list, with the ways to start another comment. A note has no blocks to pick. */
function IdleView({ actor, threads, showResolved, note, compose }: IdleProps) {
  return <>
    <button type="button" onClick={compose}>Comment on the whole {note ? 'note' : 'document'}</button>
    {note ? null : <button type="button" onClick={() => actor.send({ type: 'SELECT' })}>Select a target</button>}
    <button type="button" onClick={() => actor.send({ type: 'TOGGLE_RESOLVED' })}>{showResolved ? 'Hide resolved' : 'Show resolved'}</button>
    {threads.filter((thread) => !thread.resolved || showResolved).map((thread) => <button type="button" key={thread.id} onClick={() => actor.send({ type: 'THREAD', id: thread.id })}>{thread.context.label} · {thread.messages[0]?.body}</button>)}
  </>
}

export function Comments({ content, contentId, title, replicas, initialDraft, note, openOnMount, onClose }: Props) {
  const actor = useActorRef(commentMachine)
  const snapshot = useSelector(actor, (state) => state)
  const open = !snapshot.matches('closed')
  const threads = readThreads(content)
  const current = threads.find((thread) => thread.id === snapshot.context.id)
  const bind = useElementBinding(() => bindComments(actor, { initialDraft, openOnMount, onClose }))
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
  const composeWhole = () => actor.send({ type: 'COMPOSE', ...wholeDraft(contentId, title, note ? postitText(content) : null) })
  return <div ref={bind} className="comments-control" data-note={note || undefined} data-comment-open={open || undefined} data-comment-selecting={snapshot.matches('selecting') || undefined}>
    <button type="button" className="focus-panel__comments" onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}>Comments · {threads.filter((thread) => !thread.resolved).length}</button>
    {open && <aside className="comment-panel" aria-label="Comments">
      <header><strong>Comments</strong><button type="button" aria-label="Close comments" onClick={() => actor.send({ type: 'CLOSE' })}>×</button></header>
      {snapshot.matches('idle') && <IdleView actor={actor} threads={threads} showResolved={snapshot.context.showResolved} note={note === true} compose={composeWhole} />}
      {snapshot.matches('selecting') && <p>Click the title or a block, or select text to comment.</p>}
      {snapshot.matches('composing') && <><p>{snapshot.context.captured?.label} · {snapshot.context.captured?.excerpt}</p><form onSubmit={submit}><label>Comment<textarea name="body" required /></label><button type="submit">Post comment</button></form></>}
      {snapshot.matches('thread') && current && <><button type="button" onClick={() => actor.send({ type: 'ESCAPE' })}>Back</button><p>{current.context.label} · {current.context.location}</p>{current.targetMissing && <p className="comment-panel__missing">Target missing</p>}<blockquote>{current.context.excerpt}</blockquote>{current.messages.map((message) => <p key={message.id}>{message.body}</p>)}<button type="button" onClick={() => replicas.changeContent(contentId, (doc) => resolveThread(doc, current.id, !current.resolved))}>{current.resolved ? 'Reopen' : 'Resolve'}</button><form onSubmit={submit}><label>Reply<textarea name="body" required /></label><button type="submit">Reply</button></form></>}
    </aside>}
  </div>
}
