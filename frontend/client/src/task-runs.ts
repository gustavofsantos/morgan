import type { Agent, Assignee, Board, Message, RunState, Task, Thread } from '@morgan/protocol'

import { commentsOf } from './comments'
import { cleanBody, isAgent, messagesOf, newThread, writeMessage } from './mail'
import type { Wake } from './mail'
import { isClosed, prefixOf } from './statuses'
import type { StoredBoard, StoredTask } from './statuses'
import type { Store } from './store'

const sameAgent = (a: Assignee | null, b: Assignee | null) =>
  a?.kind === 'agent' && b?.kind === 'agent' && a.id === b.id

export const keyOf = (board: Board, task: { number: number }) => `${prefixOf(board)}-${task.number}`

/** The thread a task given to an agent is sent in: its own when it is already that agent's, else a new one. */
export function planThread(store: Store, task: StoredTask, old: Assignee | null): string | null {
  const assignee = task.assignee
  if (assignee?.kind !== 'agent' || sameAgent(old, assignee)) return task.threadId
  const thread = task.threadId == null ? undefined : store.get('thread', task.threadId) as (Thread & { archivedAt: null }) | undefined
  return thread?.agentId === assignee.id ? task.threadId : crypto.randomUUID()
}

function brief(board: Board, task: StoredTask): string {
  const status = board.statuses.find((known) => known.id === task.status)?.name ?? task.status
  const description = task.description.trim() === '' ? '(No description.)' : task.description
  return `You have a task on the taskboard "${board.title}": ${keyOf(board, task)} ${task.title}\n`
    + `${task.address} · status ${status} · ${task.priority === 'none' ? 'no priority' : task.priority}\n\n${description}\n\n`
    + `Read it with the Morgan MCP (read ${task.address}). Move it as you work with task_move `
    + '(the statuses are in read of the board) and keep its description current with task_update. '
    + 'What you answer here shows on the task.'
}

/** Sends a task that just went to an agent to its mailbox, which wakes the agent (as the core does). */
export function dispatch(writing: { store: Store; author: Task['author']; wake: Wake }, task: StoredTask, old: Assignee | null): void {
  const { store, author, wake } = writing
  const assignee = task.assignee
  if (assignee?.kind !== 'agent' || task.threadId == null || sameAgent(old, assignee)) return
  const agent = store.live('agent', assignee.id, 'O agente') as Agent & { archivedAt: null }
  const board = store.get('board', task.boardId) as StoredBoard
  const tx = store.begin(author)
  const subject = `${keyOf(board, task)} ${task.title}`.slice(0, 200)
  const thread = (store.get('thread', task.threadId) as Thread | undefined)
    ?? newThread(tx, store, { agent, subject, forwardedFrom: null, id: task.threadId })
  writeMessage(tx, store, { author, thread, body: cleanBody(brief(board, task)) })
  tx.commit()
  if (!isAgent(author, agent)) wake(agent.id, thread.id)
}

/** What a read of tasks needs: the store and the agents running now. */
export interface Reading { store: Store; working?: Set<string> }

interface Run { agent: Agent; thread: Thread }

/** The state of a thread no run reads now (as the core's `state`). */
function state({ agent, thread }: Run, messages: Message[], review: boolean): RunState {
  const last = messages.at(-1)
  if (last == null || !isAgent(last.author, agent)) return 'queued'
  const read = messages.findIndex((message) => message.id === thread.seen)
  const unread = messages.slice(read + 1).some((message) => !isAgent(message.author, agent))
  if (unread) return 'failed'
  return review ? 'review' : 'needsYou'
}

/** Whether the task is in the last started status of a board with more than one, like In Review. */
function inReview(board: Board, task: StoredTask): boolean {
  const started = board.statuses.filter((status) => status.category === 'started')
  return started.length > 1 && started.at(-1)?.id === task.status
}

/** The agent and thread of a task given to an agent, while both are live and the thread is open. */
function liveRun(store: Store, task: StoredTask): Run | null {
  const assignee = task.assignee
  if (assignee?.kind !== 'agent' || task.threadId == null) return null
  const agent = store.get('agent', assignee.id) as (Agent & { archivedAt: number | null }) | undefined
  const thread = store.get('thread', task.threadId) as Thread | undefined
  if (agent == null || agent.archivedAt != null || thread?.agentId !== agent.id) return null
  return thread.resolvedAt == null ? { agent, thread } : null
}

/** Where the agent of a task stands; `working` while the agent has an open work on its mailbox. */
function runOf({ store, working }: Reading, board: Board, task: StoredTask): RunState | null {
  const category = board.statuses.find((status) => status.id === task.status)?.category
  const run = category != null && isClosed(category) ? null : liveRun(store, task)
  if (run == null) return null
  const messages = messagesOf(store, run.thread.id)
  const last = messages.at(-1)
  if (working?.has(run.agent.id) === true && last != null && !isAgent(last.author, run.agent)) return 'working'
  return state(run, messages, inReview(board, task))
}

/** A stored task as clients read it: with its key and its agent's state. */
export function filled(reading: Reading, board: Board, task: StoredTask): Task {
  return { ...task, key: keyOf(board, task), run: runOf(reading, board, task), comments: commentsOf(reading.store, task.id) }
}
