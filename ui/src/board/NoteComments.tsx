// Comments on a note: the Comment tool on a post-it (or its count marker) opens a popover beside the
// note, which follows it while the board pans and zooms, like Figma and Miro. The thread lives in
// the note's content doc, like a document's.
import { useActorRef, useSelector } from '@xstate/react'
import { assign, setup } from 'xstate'
import { postitText } from './content'
import { ComposeCard } from './ComposeCard'
import { useElementBinding } from './elementBinding'
import { bindPopover } from './popoverBinding'
import type { BoardReplicas } from './replicas'
import { ThreadCard } from './ThreadCard'
import { threadCardsMachine, threadWrites } from './threadCards'
import { noteDraft, readThreads } from './threads'
import { useContent } from './useContent'

/** Sent on the window with a `NoteCommentTarget` to open a note's comments. */
export const NOTE_COMMENT_EVENT = 'morgan-note-comment'
export type NoteCommentTarget = { contentId: string; nodeId: string }

type Events = { type: 'OPEN'; target: NoteCommentTarget } | { type: 'CLOSE' }
const noteCommentsMachine = setup({ types: { context: {} as { target: NoteCommentTarget | null; opened: number }, events: {} as Events } }).createMachine({
  context: { target: null, opened: 0 },
  on: {
    OPEN: { actions: assign(({ context, event }) => ({ target: event.target, opened: context.opened + 1 })) },
    CLOSE: { actions: assign({ target: null }) },
  },
})

type PopoverProps = { replicas: BoardReplicas; target: NoteCommentTarget; close: () => void }

/** A note with no thread yet opens straight onto a comment draft; one with threads opens beside them. */
function NotePopover({ replicas, target, close }: PopoverProps) {
  const { contentId, nodeId } = target
  const content = useContent(replicas, contentId, (doc) => doc)
  const actor = useActorRef(threadCardsMachine)
  const { active, draft } = useSelector(actor, (state) => state.context)
  const initial = readThreads(content).length ? null : noteDraft(contentId, postitText(content))
  const bind = useElementBinding((popover) => bindPopover(popover, { nodeId, actor, initial, close }))
  const writes = threadWrites(replicas, contentId)
  return (
    <section ref={bind} className="note-popover" aria-label="Comments on note" data-comment-open>
      <header><strong>Comments</strong><button type="button" aria-label="Close comments" onClick={close}>×</button></header>
      {readThreads(content).filter((thread) => !thread.resolved).map((thread) => (
        <ThreadCard key={thread.id} thread={thread} active={active === thread.id} onActivate={() => actor.send({ type: 'ACTIVATE', id: active === thread.id ? null : thread.id })} onReply={(body) => writes.reply(thread, body)} onResolve={() => { writes.resolve(thread); actor.send({ type: 'ACTIVATE', id: null }) }} />
      ))}
      {draft
        ? <ComposeCard draft={draft} onPost={(body) => actor.send({ type: 'ACTIVATE', id: writes.post(draft, body) })} onCancel={() => actor.send({ type: 'ESCAPE' })} />
        : <button type="button" className="note-popover__add" onClick={() => actor.send({ type: 'DRAFT', draft: noteDraft(contentId, postitText(content)) })}>Add a comment</button>}
    </section>
  )
}

export function NoteComments({ replicas }: { replicas: BoardReplicas }) {
  const actor = useActorRef(noteCommentsMachine)
  const { target, opened } = useSelector(actor, ({ context }) => context)
  const bind = useElementBinding(() => {
    const onOpen = (event: Event) => actor.send({ type: 'OPEN', target: (event as CustomEvent<NoteCommentTarget>).detail })
    // Escape steps back through the popover; a document in focus keeps its own Escape.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.focus-panel') || !document.querySelector('.note-popover')) return
      event.preventDefault()
      window.dispatchEvent(new Event('morgan-comment-escape'))
    }
    window.addEventListener(NOTE_COMMENT_EVENT, onOpen)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener(NOTE_COMMENT_EVENT, onOpen); window.removeEventListener('keydown', onKey) }
  })
  return <span ref={bind} className="note-comments">{target && <NotePopover key={opened} replicas={replicas} target={target} close={() => actor.send({ type: 'CLOSE' })} />}</span>
}
