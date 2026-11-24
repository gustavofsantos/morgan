import { assign, setup } from 'xstate'
import { readString, scalar, type ContentDoc } from './content'
import { uuidv7 } from './uuid'

export type Anchor = { document: string; block?: string; quote?: string }
export type ThreadContext = { label: string; location: string; excerpt: string }
export type Thread = { id: string; anchor: Anchor; context: ThreadContext; messages: { id: string; body: string; created_at: number }[]; resolved: boolean; created_at: number; targetMissing: boolean }

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}
export function readThreads(content: ContentDoc | undefined): Thread[] {
  return Object.entries(content?.threads ?? {}).flatMap(([id, raw]) => {
    const thread = object(raw), a = object(thread?.anchor), c = object(thread?.context)
    const document = readString(a?.document), label = readString(c?.label), location = readString(c?.location), excerpt = readString(c?.excerpt)
    if (!thread || !document || label === undefined || location === undefined || excerpt === undefined || !Array.isArray(thread.messages)) return []
    const block = readString(a?.block), quote = readString(a?.quote)
    const messages = thread.messages.flatMap((value: unknown) => {
      const m = object(value), id = readString(m?.id), body = readString(m?.body)
      return id !== undefined && body !== undefined && typeof m?.created_at === 'number' ? [{ id, body, created_at: m.created_at }] : []
    })
    const target = block ? object(content?.blocks?.[block]) : undefined
    return [{ id, anchor: { document, ...(block === undefined ? {} : { block }), ...(quote === undefined ? {} : { quote }) }, context: { label, location, excerpt }, messages, resolved: thread.resolved === true, created_at: typeof thread.created_at === 'number' ? thread.created_at : 0, targetMissing: !!block && (!target || target.archived_at != null || (quote !== undefined && !readString(target.text)?.includes(quote))) }]
  }).toSorted((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
}

export type ThreadDraft = { anchor: Anchor; context: ThreadContext }

export function draftForTarget(docId: string, title: string, target: Element): ThreadDraft {
  const block = target.closest<HTMLElement>('[data-block-id]')
  const selection = window.getSelection()
  const quote = block && selection?.anchorNode && selection.focusNode
    && block.contains(selection.anchorNode) && block.contains(selection.focusNode)
    ? selection.toString().trim() : ''
  const blockId = block?.dataset.blockId
  return {
    anchor: { document: docId, ...(blockId ? { block: blockId } : {}), ...(quote ? { quote } : {}) },
    context: { label: blockId ? (quote ? 'Text' : 'Block') : 'Document', location: title, excerpt: quote || block?.textContent || title },
  }
}

/** The draft for a thread on the whole document or note that holds it. */
export function wholeDraft(contentId: string, title: string, note: string | null): ThreadDraft {
  return note === null
    ? { anchor: { document: contentId }, context: { label: 'Document', location: title, excerpt: title } }
    : noteDraft(contentId, note)
}

/** A thread on a whole note (its content doc holds the thread, like a document's). */
export function noteDraft(contentId: string, text: string): ThreadDraft {
  return { anchor: { document: contentId }, context: { label: 'Note', location: 'Note', excerpt: text.trim() || 'Empty note' } }
}

type RawThread = { anchor: Record<string, unknown>; context: Record<string, unknown>; messages: { id: unknown; body: unknown; created_at: number }[]; resolved: boolean; created_at: number }
export function addThread(doc: ContentDoc, anchor: Anchor, context: ThreadContext, body: string): string {
  const id = uuidv7(), now = Date.now()
  doc.threads ??= {}
  doc.threads[id] = { anchor: { document: scalar(anchor.document), ...(anchor.block ? { block: scalar(anchor.block) } : {}), ...(anchor.quote ? { quote: scalar(anchor.quote) } : {}) }, context: { label: scalar(context.label), location: scalar(context.location), excerpt: scalar(context.excerpt) }, messages: [{ id: scalar(uuidv7()), body: scalar(body), created_at: now }], resolved: false, created_at: now } satisfies RawThread
  return id
}
export function replyThread(doc: ContentDoc, id: string, body: string) {
  const thread = doc.threads?.[id] as RawThread | undefined
  thread?.messages.push({ id: scalar(uuidv7()), body: scalar(body), created_at: Date.now() })
}
export function resolveThread(doc: ContentDoc, id: string, resolved: boolean) {
  const thread = doc.threads?.[id] as RawThread | undefined
  if (thread) thread.resolved = resolved
}

type Event = { type: 'OPEN' } | { type: 'SELECT' } | { type: 'COMPOSE'; anchor: Anchor; context: ThreadContext } | { type: 'THREAD'; id: string } | { type: 'ESCAPE' } | { type: 'CLOSE' } | { type: 'TOGGLE_RESOLVED' }
export const commentMachine = setup({ types: { context: {} as { anchor: Anchor | null; captured: ThreadContext | null; id: string | null; showResolved: boolean }, events: {} as Event } }).createMachine({
  context: { anchor: null, captured: null, id: null, showResolved: false }, initial: 'closed',
  on: { CLOSE: { target: '.closed' }, THREAD: { target: '.thread', actions: assign(({ event }) => ({ id: event.id })) }, COMPOSE: { target: '.composing', actions: assign(({ event }) => ({ anchor: event.anchor, captured: event.context })) }, SELECT: { target: '.selecting' }, TOGGLE_RESOLVED: { actions: assign(({ context }) => ({ showResolved: !context.showResolved })) } },
  states: {
    closed: { on: { OPEN: 'idle', SELECT: 'selecting', COMPOSE: { target: 'composing', actions: assign(({ event }) => ({ anchor: event.anchor, captured: event.context })) } } },
    idle: { on: { SELECT: 'selecting', THREAD: { target: 'thread', actions: assign(({ event }) => ({ id: event.id })) }, COMPOSE: { target: 'composing', actions: assign(({ event }) => ({ anchor: event.anchor, captured: event.context })) }, ESCAPE: 'closed' } },
    selecting: { on: { COMPOSE: { target: 'composing', actions: assign(({ event }) => ({ anchor: event.anchor, captured: event.context })) }, ESCAPE: 'idle' } },
    composing: { on: { THREAD: { target: 'thread', actions: assign(({ event }) => ({ id: event.id })) }, ESCAPE: 'idle' } },
    thread: { on: { ESCAPE: 'idle', THREAD: { actions: assign(({ event }) => ({ id: event.id })) } } },
  },
})
