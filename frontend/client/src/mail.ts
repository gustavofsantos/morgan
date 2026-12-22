import type { Agent, Author, Message, Thread, ThreadContent, ThreadSummary } from '@morgan/protocol'

import { findAgent, liveAgents } from './agents'
import { requestsOf } from './request-list'
import { MorganError } from './client'
import type { Store, Stored, Tx } from './store'

type StoredThread = Thread & Stored
type StoredMessage = Message & Stored

const SUBJECT_MAX = 200
const BODY_MAX = 20000

/** Called for each message the agent did not write itself: the daemon would run the agent. */
export type Wake = (agent: string, thread: string) => void

function cleanText(text: string, max: number, message: string): string {
  const trimmed = text.trim()
  const count = [...trimmed].length
  if (count === 0 || count > max) throw new MorganError('invalid', message)
  return trimmed
}

export const cleanBody = (body: string) => cleanText(body, BODY_MAX, `A message has 1 to ${BODY_MAX} characters`)

export function isAgent(author: Author, agent: Agent): boolean {
  return author.kind === 'agent' && author.name === agent.name
}

export function messagesOf(store: Store, thread: string): Message[] {
  return store.all<StoredMessage>('message')
    .filter((message) => message.threadId === thread)
    .toSorted((a, b) => a.createdAt - b.createdAt)
}

function threadOf(store: Store, id: string): StoredThread {
  const found = store.get('thread', id)
  if (found == null) throw new MorganError('not_found', `Thread ${id} does not exist`)
  return found as StoredThread
}

/** The threads of one mailbox, or of all, latest message first. */
export function listThreads(store: Store, args: { agent: string | null } | undefined): ThreadSummary[] {
  const only = args?.agent == null ? null : findAgent(store, args.agent)
  return liveAgents(store)
    .filter((agent) => only == null || agent.id === only.id)
    .flatMap((agent) => store.all<StoredThread>('thread').filter((thread) => thread.agentId === agent.id).flatMap((thread) => {
      const messages = messagesOf(store, thread.id)
      const last = messages.at(-1)
      if (last == null) return []
      const parked = requestsOf(store, thread.id).filter((request) => request.state === 'parked').length
      const needsYou = parked > 0 || (thread.resolvedAt == null && last.author.kind !== 'person')
      return [{ thread, mailbox: agent.mailbox, last, count: messages.length, needsYou, parked }]
    }))
    .toSorted((a, b) => b.last.createdAt - a.last.createdAt)
}

export function openThread(store: Store, args: { thread: string }, depth = 2): ThreadContent {
  const thread = threadOf(store, args.thread)
  const agent = store.get('agent', thread.agentId) as (Agent & Stored) | undefined
  const forwarded = thread.forwardedFrom != null && depth > 0
    ? openThread(store, { thread: thread.forwardedFrom }, depth - 1)
    : null
  return { thread, mailbox: agent?.mailbox ?? '', messages: messagesOf(store, thread.id), forwarded, requests: requestsOf(store, thread.id) }
}

/** Who writes to a mailbox, and what the daemon would do with it. */
export interface Writing { store: Store; author: Author; wake: Wake }

export function newThread(tx: Tx, store: Store, init: { agent: Agent; subject: string; forwardedFrom: string | null; id?: string }): Thread {
  const id = init.id ?? crypto.randomUUID()
  const { agent, subject, forwardedFrom } = init
  const thread: StoredThread = {
    id, address: `morgan://thread/${id}`, agentId: agent.id, subject, forwardedFrom,
    createdAt: store.now(), resolvedAt: null, seen: null, archivedAt: null,
  }
  return tx.create({ kind: 'thread', id, board: agent.id }, thread)
}

/** Writes a message; a resolved thread opens again. */
/** An agent that answers in its own thread has read it, so the task shows its answer, not a failed run. */
function readUp(tx: Tx, store: Store, thread: Thread) {
  const last = messagesOf(store, thread.id).at(-1)
  if (last != null && thread.seen !== last.id) tx.update({ kind: 'thread', id: thread.id, board: thread.agentId }, { seen: last.id })
}

export function writeMessage(tx: Tx, store: Store, written: { author: Author; thread: Thread; body: string }): Message {
  const { author, thread, body } = written
  if (thread.resolvedAt != null) tx.update({ kind: 'thread', id: thread.id, board: thread.agentId }, { resolvedAt: null })
  const id = crypto.randomUUID()
  const message: StoredMessage = {
    id, address: `morgan://message/${id}`, threadId: thread.id, agentId: thread.agentId, author, body,
    createdAt: store.now(), archivedAt: null,
  }
  return tx.create({ kind: 'message', id, board: thread.agentId }, message)
}

interface PostArgs { agent: string; thread: string | null; subject: string | null; body: string }

export function postMessage({ store, author, wake }: Writing, args: PostArgs) {
  const body = cleanBody(args.body)
  const agent = findAgent(store, args.agent)
  const tx = store.begin(author)
  let thread: Thread
  if (args.thread == null) {
    const subject = cleanText(args.subject ?? '', SUBJECT_MAX, `A new thread needs a subject of 1 to ${SUBJECT_MAX} characters`)
    thread = newThread(tx, store, { agent, subject, forwardedFrom: null })
  } else {
    thread = threadOf(store, args.thread)
    if (thread.agentId !== agent.id) throw new MorganError('invalid', `Thread ${thread.id} does not belong to mailbox #${agent.mailbox}`)
  }
  if (isAgent(author, agent)) readUp(tx, store, thread)
  const value = writeMessage(tx, store, { author, thread, body })
  const change = tx.commit()
  if (!isAgent(author, agent)) wake(agent.id, thread.id)
  return { value, change }
}

export function forwardThread({ store, author, wake }: Writing, args: { thread: string; agent: string; note: string }) {
  const source = threadOf(store, args.thread)
  const agent = findAgent(store, args.agent)
  const note = args.note.trim()
  const tx = store.begin(author)
  const thread = newThread(tx, store, { agent, subject: source.subject, forwardedFrom: source.id })
  writeMessage(tx, store, { author, thread, body: cleanBody(note === '' ? 'Forwarded.' : note) })
  const change = tx.commit()
  if (!isAgent(author, agent)) wake(agent.id, thread.id)
  return { value: thread, change }
}

export function resolveThread(store: Store, author: Author, args: { thread: string; resolved: boolean }) {
  const old = threadOf(store, args.thread)
  const tx = store.begin(author)
  const resolvedAt = args.resolved ? old.resolvedAt ?? store.now() : null
  const value = tx.update<StoredThread>({ kind: 'thread', id: old.id, board: old.agentId }, { resolvedAt })
  return { value: value as Thread, change: tx.commit() }
}
