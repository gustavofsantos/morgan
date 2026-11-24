// Comments on a note: the Comment tool on a post-it opens the same panel a document has, without a
// focus panel. The thread lives in the note's content doc, like a document's.
import { useActorRef, useSelector } from '@xstate/react'
import { assign, setup } from 'xstate'
import { postitText } from './content'
import { Comments } from './CommentPanel'
import { useElementBinding } from './elementBinding'
import type { BoardReplicas } from './replicas'
import { noteDraft, readThreads } from './threads'
import { useContent } from './useContent'

/** Sent on the window with the note's content id to open its comments. */
export const NOTE_COMMENT_EVENT = 'morgan-note-comment'

type Events = { type: 'OPEN'; contentId: string } | { type: 'CLOSE' }
const noteCommentsMachine = setup({ types: { context: {} as { contentId: string | null; opened: number }, events: {} as Events } }).createMachine({
  context: { contentId: null, opened: 0 },
  on: {
    OPEN: { actions: assign(({ context, event }) => ({ contentId: event.contentId, opened: context.opened + 1 })) },
    CLOSE: { actions: assign({ contentId: null }) },
  },
})

/** A note with no thread yet opens straight onto a comment draft; one with threads opens their list. */
function NotePanel({ replicas, contentId, close }: { replicas: BoardReplicas; contentId: string; close: () => void }) {
  const content = useContent(replicas, contentId, (doc) => doc)
  if (!content) return null
  const draft = readThreads(content).length ? null : noteDraft(contentId, postitText(content))
  return <Comments content={content} contentId={contentId} title="Note" replicas={replicas} initialDraft={draft} note openOnMount onClose={close} />
}

export function NoteComments({ replicas }: { replicas: BoardReplicas }) {
  const actor = useActorRef(noteCommentsMachine)
  const { contentId, opened } = useSelector(actor, ({ context }) => context)
  const bind = useElementBinding(() => {
    const onOpen = (event: Event) => actor.send({ type: 'OPEN', contentId: (event as CustomEvent<string>).detail })
    // Escape steps back through the panel, like in a document; a focus panel keeps its own Escape.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.focus-panel') || !document.querySelector('[data-comment-open]')) return
      event.preventDefault()
      window.dispatchEvent(new Event('morgan-comment-escape'))
    }
    window.addEventListener(NOTE_COMMENT_EVENT, onOpen)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener(NOTE_COMMENT_EVENT, onOpen); window.removeEventListener('keydown', onKey) }
  })
  return <span ref={bind} className="note-comments">{contentId && <NotePanel key={opened} replicas={replicas} contentId={contentId} close={() => actor.send({ type: 'CLOSE' })} />}</span>
}
