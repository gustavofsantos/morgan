import type { Morgan } from '@morgan/client'
import type { AgentInit } from '@morgan/protocol'

/** An agent's fields as the settings form sends them; `id` null is a new agent. */
export interface Draft extends Required<Omit<AgentInit, 'model'>> { id: string | null; model: string | null }

/** What the person asks of a mailbox. */
export type Job =
  | { do: 'reply'; body: string }
  | { do: 'start'; subject: string; body: string }
  | { do: 'forward'; agent: string; note: string }
  | { do: 'resolve'; resolved: boolean }
  | { do: 'save'; draft: Draft }
  | { do: 'remove'; agent: string }
  | { do: 'newSession'; agent: string }
  | { do: 'decide'; request: string; approve: boolean; hash: string; note: string | null }

export interface Where { agent: string | null; thread: string | null }

/** Where the screen goes after a job: a new thread opens, a new agent's mailbox shows. */
export interface Landed { thread?: string | null; agent?: string | null; changes?: string[] }

function saveAgent(morgan: Morgan, draft: Draft) {
  const { id, ...fields } = draft
  if (id == null) return morgan.mail.createAgent({ ...fields, model: fields.model ?? undefined })
  return morgan.mail.updateAgent(id, fields)
}

/** Does the job; what it answers says where to go next. */
export async function perform(morgan: Morgan, where: Where, job: Job): Promise<Landed> {
  const { mail } = morgan
  const thread = where.thread ?? ''
  const agent = where.agent ?? ''
  switch (job.do) {
    case 'reply': await mail.reply(agent, thread, job.body); return {}
    case 'start': return { thread: (await mail.startThread(agent, job.subject, job.body)).value.threadId }
    case 'forward': await mail.forward(thread, job.agent, job.note); return {}
    case 'resolve': await mail.resolve(thread, job.resolved); return {}
    case 'save': return { agent: (await saveAgent(morgan, job.draft)).value.id }
    case 'remove': return { agent: null, thread: null, changes: [(await mail.removeAgent(job.agent)).change.id] }
    case 'newSession': await mail.updateAgent(job.agent, { session: null }); return {}
    case 'decide': await mail.decide({ request: job.request, approve: job.approve, hash: job.hash, note: job.note }); return {}
  }
}

/** What each job says when it is done, if anything. */
export function doneText(job: Job, agentName: (id: string) => string): string | null {
  if (job.do === 'forward') return `Forwarded to #${agentName(job.agent)}`
  if (job.do === 'remove') return 'Agent removed'
  if (job.do === 'newSession') return 'The next message starts a new session'
  if (job.do === 'decide') return job.approve ? 'Approved: the runner executes it next' : 'Rejected: the agent hears why'
  return null
}
