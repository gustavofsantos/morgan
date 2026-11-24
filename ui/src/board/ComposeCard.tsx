// The card for a comment being written: what it is about (the captured context) and the box.
import { BodyForm } from './ThreadCard'
import type { ThreadDraft } from './threads'

type Props = { draft: ThreadDraft; onPost: (body: string) => void; onCancel: () => void }

export function ComposeCard({ draft, onPost, onCancel }: Props) {
  return (
    <article className="thread-card thread-card--compose" data-active aria-label="New comment">
      <div className="thread-card__thread">
        <blockquote>{draft.context.label} · {draft.context.excerpt}</blockquote>
        <BodyForm label="Comment" submit="Post comment" onSubmit={onPost} />
        <button type="button" className="thread-card__resolve" onClick={onCancel}>Cancel</button>
      </div>
    </article>
  )
}
