// The state of comment cards beside a document or a note: which thread is open, whether a draft
// is being written, and whether the next click picks a target. The thread data lives in the content
// doc (threads.ts); this is only what the person is doing with it.
import { assign, setup } from 'xstate'
import type { BoardReplicas } from './replicas'
import { addThread, replyThread, resolveThread, type Thread, type ThreadDraft } from './threads'

type Context = { active: string | null; draft: ThreadDraft | null; selecting: boolean }
type Events =
  | { type: 'ACTIVATE'; id: string | null }
  | { type: 'DRAFT'; draft: ThreadDraft }
  | { type: 'PICK' }
  | { type: 'ESCAPE' }

export const threadCardsMachine = setup({ types: { context: {} as Context, events: {} as Events } }).createMachine({
  context: { active: null, draft: null, selecting: false },
  on: {
    ACTIVATE: { actions: assign(({ event }) => ({ active: event.id, draft: null, selecting: false })) },
    DRAFT: { actions: assign(({ event }) => ({ draft: event.draft, active: null, selecting: false })) },
    PICK: { actions: assign({ selecting: true, draft: null }) },
    // One step back per press: the draft, then the pick mode, then the open thread.
    ESCAPE: [
      { guard: ({ context }) => context.draft !== null, actions: assign({ draft: null }) },
      { guard: ({ context }) => context.selecting, actions: assign({ selecting: false }) },
      { actions: assign({ active: null }) },
    ],
  },
})

/** Whether Escape has anything to step back from. */
export const hasOpenCard = ({ active, draft, selecting }: Context): boolean => active !== null || draft !== null || selecting

/** The writes a card makes, to the content doc that holds the threads. */
export function threadWrites(replicas: BoardReplicas, contentId: string) {
  return {
    post(draft: ThreadDraft, body: string): string {
      let id = ''
      replicas.changeContent(contentId, (doc) => { id = addThread(doc, draft.anchor, draft.context, body) })
      return id
    },
    reply: (thread: Thread, body: string) => replicas.changeContent(contentId, (doc) => replyThread(doc, thread.id, body)),
    resolve: (thread: Thread) => replicas.changeContent(contentId, (doc) => resolveThread(doc, thread.id, !thread.resolved)),
  }
}
