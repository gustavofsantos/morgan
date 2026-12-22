import type { Agent, AgentInit, AgentOutput, AgentPatch, Author } from '@morgan/protocol'

import { MorganError } from './client'
import type { Store, Stored } from './store'

export type StoredAgent = Agent & Stored

const NAME_MAX = 80
const MAILBOX_MAX = 40

/** Claude Code, resuming the agent's session or starting one with its instructions. The template only
 * chooses flags; the values reach the command as $MORGAN_* variables in the person's login shell. */
export const DEFAULT_COMMAND = 'claude -p "$MORGAN_PROMPT" --output-format json\n'
  + '{% if model %}--model "$MORGAN_MODEL"{% endif %}\n'
  + '{% if session %}--resume "$MORGAN_SESSION"{% else %}--append-system-prompt "$MORGAN_INSTRUCTIONS"{% endif %}\n'
  + '{% for n in more_repos %}--add-dir "$MORGAN_REPO_{{ n }}" {% endfor %}'
/** What `claude -p --output-format json` prints. */
export const DEFAULT_OUTPUT: AgentOutput = { format: 'json', answer: 'result', session: 'session_id', failed: 'is_error' }
export const DEFAULT_INSTRUCTIONS =
  'You are {{ name }}, the agent of the mailbox #{{ mailbox }} in Morgan. Each turn brings the new messages of one thread. '
  + 'Answer in plain text or Markdown: your answer is posted in that thread as your reply.'
export const DEFAULT_TEMPLATE =
  'Subject: {{ subject }}\nMessages:\n{{ messages }}{% if note %}\nForwarding note: {{ note }}{% endif %}'

/** The live agents, by name. */
export function listAgents(store: Store): Agent[] {
  return liveAgents(store).toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
}

export function liveAgents(store: Store): StoredAgent[] {
  return store.all<StoredAgent>('agent').filter((agent) => agent.archivedAt == null)
}

/** An agent by id, address or mailbox name (with or without the `#`). */
export function findAgent(store: Store, key: string): StoredAgent {
  const id = key.replace(/^morgan:\/\/agent\//, '')
  const name = id.replace(/^#+/, '')
  const found = liveAgents(store).find((agent) => agent.id === id || agent.mailbox === name)
  if (found == null) throw new MorganError('not_found', `Mailbox ${id} does not exist`)
  return found
}

function personOnly(author: Author): void {
  if (author.kind !== 'person') throw new MorganError('invalid', 'only the person creates, changes or removes agents')
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  const count = [...trimmed].length
  if (count === 0 || count > NAME_MAX) throw new MorganError('invalid', `An agent's name has 1 to ${NAME_MAX} characters`)
  return trimmed
}

export function cleanMailbox(name: string): string {
  const trimmed = name.trim().replace(/^#+/, '')
  if (!/^[a-z0-9-]+$/.test(trimmed) || trimmed.length > MAILBOX_MAX) {
    throw new MorganError('invalid', 'A mailbox name uses lowercase letters, numbers and hyphens')
  }
  return trimmed
}

function nonEmpty(text: string | null | undefined): string | null {
  const trimmed = text?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

function uniqueMailbox(store: Store, agent: Agent): void {
  if (liveAgents(store).some((other) => other.id !== agent.id && other.mailbox === agent.mailbox)) {
    throw new MorganError('invalid', `Mailbox #${agent.mailbox} already exists`)
  }
}

function target(agent: Agent) {
  return { kind: 'agent' as const, id: agent.id, board: agent.id }
}

export function createAgent(store: Store, author: Author, args: { agent: AgentInit }) {
  personOnly(author)
  const init = args.agent
  const id = crypto.randomUUID()
  const agent: StoredAgent = {
    id, address: `morgan://agent/${id}`, name: cleanName(init.name), mailbox: cleanMailbox(init.mailbox),
    repositories: (init.repositories ?? []).flatMap((repo: string) => nonEmpty(repo) ?? []),
    model: nonEmpty(init.model), instructions: init.instructions ?? DEFAULT_INSTRUCTIONS,
    template: init.template ?? DEFAULT_TEMPLATE, command: nonEmpty(init.command) ?? DEFAULT_COMMAND,
    output: init.output ?? DEFAULT_OUTPUT, session: null, createdAt: store.now(), archivedAt: null,
  }
  uniqueMailbox(store, agent)
  const tx = store.begin(author)
  tx.create(target(agent), agent)
  return { value: agent as Agent, change: tx.commit() }
}

function patched(old: Agent, patch: AgentPatch): Partial<Agent> {
  return {
    name: patch.name == null ? undefined : cleanName(patch.name),
    mailbox: patch.mailbox == null ? undefined : cleanMailbox(patch.mailbox),
    repositories: patch.repositories?.flatMap((repo: string) => nonEmpty(repo) ?? []),
    model: patch.model === undefined ? undefined : nonEmpty(patch.model),
    instructions: patch.instructions ?? undefined,
    template: patch.template ?? undefined,
    command: patch.command == null ? undefined : nonEmpty(patch.command) ?? DEFAULT_COMMAND,
    output: patch.output ?? undefined,
    session: patch.session === undefined ? old.session : nonEmpty(patch.session),
  }
}

export function updateAgent(store: Store, author: Author, args: { agent: string; patch: AgentPatch }) {
  personOnly(author)
  const old = findAgent(store, args.agent)
  const patch = patched(old, args.patch)
  uniqueMailbox(store, { ...old, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) })
  const tx = store.begin(author)
  const value = tx.update<StoredAgent>(target(old), patch)
  return { value: value as Agent, change: tx.commit() }
}

/** Archives an agent; its threads stay readable, and Undo brings it back. */
export function removeAgent(store: Store, author: Author, args: { agent: string }) {
  personOnly(author)
  const old = findAgent(store, args.agent)
  const tx = store.begin(author)
  const value = tx.update<StoredAgent>(target(old), { archivedAt: store.now() })
  return { value: value as Agent, change: tx.commit() }
}
