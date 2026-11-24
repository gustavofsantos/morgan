// The comment history of a document, docked right: every thread, resolved ones included (the
// margin shows only open threads). Reply and Resolve work here the same as on a margin card.
import { useActorRef, useSelector } from '@xstate/react'
import { useElementBinding } from './elementBinding'
import type { ContentDoc } from './content'
import type { BoardReplicas } from './replicas'
import { ThreadCard } from './ThreadCard'
import { threadWrites } from './threadCards'
import { commentMachine, readThreads } from './threads'

type Props = { content: ContentDoc; contentId: string; replicas: BoardReplicas }

export function Comments({ content, contentId, replicas }: Props) {
  const actor = useActorRef(commentMachine)
  const snapshot = useSelector(actor, (state) => state)
  const open = !snapshot.matches('closed')
  const { id, showResolved } = snapshot.context
  const threads = readThreads(content)
  const writes = threadWrites(replicas, contentId)
  const bind = useElementBinding(() => {
    const onEscape = () => actor.send({ type: 'ESCAPE' })
    window.addEventListener('morgan-comment-escape', onEscape)
    return () => window.removeEventListener('morgan-comment-escape', onEscape)
  })
  return <div ref={bind} className="comments-control" data-comment-open={open || undefined}>
    <button type="button" className="focus-panel__comments" onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}>Comments · {threads.filter((thread) => !thread.resolved).length}</button>
    {open && <aside className="comment-panel" aria-label="Comment history">
      <header><strong>Comments</strong><button type="button" aria-label="Close comments" onClick={() => actor.send({ type: 'CLOSE' })}>×</button></header>
      <button type="button" onClick={() => actor.send({ type: 'TOGGLE_RESOLVED' })}>{showResolved ? 'Hide resolved' : 'Show resolved'}</button>
      {threads.length === 0 && <p>No comments yet. Select text in the document and use Add comment.</p>}
      {threads.filter((thread) => !thread.resolved || showResolved).map((thread) => (
        <ThreadCard key={thread.id} thread={thread} active={id === thread.id} onActivate={() => actor.send(id === thread.id ? { type: 'ESCAPE' } : { type: 'THREAD', id: thread.id })} onReply={(body) => writes.reply(thread, body)} onResolve={() => writes.resolve(thread)} />
      ))}
    </aside>}
  </div>
}
