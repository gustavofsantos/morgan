// A document's comments in its right margin, like Google Docs: a card beside the block each thread
// is about, an add-comment button beside the caret, and the open thread highlighted in the text.
// Resolved threads are in the history panel (CommentPanel.tsx).
import { useActorRef, useSelector } from '@xstate/react'
import { CommentBubble } from './CommentBubble'
import { ComposeCard } from './ComposeCard'
import { CommentIcon } from '../icons'
import type { ContentDoc } from './content'
import { bindMargin } from './marginBinding'
import { useElementBinding } from './elementBinding'
import type { BoardReplicas } from './replicas'
import { ThreadCard } from './ThreadCard'
import { hasOpenCard, threadCardsMachine, threadWrites } from './threadCards'
import { draftForTarget, readThreads, wholeDraft, type ThreadDraft } from './threads'

type Props = { content: ContentDoc; contentId: string; title: string; replicas: BoardReplicas; initialDraft: ThreadDraft | null }

export function MarginComments({ content, contentId, title, replicas, initialDraft }: Props) {
  const actor = useActorRef(threadCardsMachine)
  const context = useSelector(actor, (state) => state.context)
  const { active, draft, selecting } = context
  const writes = threadWrites(replicas, contentId)
  const bind = useElementBinding((margin) => bindMargin(margin, actor, { initialDraft }))
  const addComment = (button: HTMLElement) => {
    const block = button.dataset.block ? document.querySelector<HTMLElement>(`.focus-panel [data-block-id="${CSS.escape(button.dataset.block)}"]`) : null
    actor.send({ type: 'DRAFT', draft: block ? draftForTarget(contentId, title, block) : wholeDraft(contentId, title, null) })
  }
  return (
    <aside ref={bind} className="doc-margin" aria-label="Comments" data-pinned={active ?? (draft ? 'draft' : undefined)} data-margin-active={hasOpenCard(context) || undefined} data-comment-selecting={selecting || undefined}>
      <button type="button" className="doc-margin__add" hidden aria-label="Add comment" title="Add comment (⌘⌥M)" onMouseDown={(event) => event.preventDefault()} onClick={(event) => addComment(event.currentTarget)}><CommentIcon size={14} /></button>
      <CommentBubble contentId={contentId} title={title} />
      {selecting && <p className="doc-margin__hint">Click the title or a block, or select text to comment.</p>}
      {readThreads(content).filter((thread) => !thread.resolved).map((thread) => (
        <div key={thread.id} className="doc-margin__slot" data-slot={thread.id} data-block={thread.anchor.block}>
          <ThreadCard thread={thread} active={active === thread.id} onActivate={() => actor.send({ type: 'ACTIVATE', id: active === thread.id ? null : thread.id })} onReply={(body) => writes.reply(thread, body)} onResolve={() => { writes.resolve(thread); actor.send({ type: 'ACTIVATE', id: null }) }} />
        </div>
      ))}
      {draft && (
        <div className="doc-margin__slot" data-slot="draft" data-block={draft.anchor.block}>
          <ComposeCard draft={draft} onPost={(body) => actor.send({ type: 'ACTIVATE', id: writes.post(draft, body) })} onCancel={() => actor.send({ type: 'ESCAPE' })} />
        </div>
      )}
    </aside>
  )
}
