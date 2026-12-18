import type { Agent, Author, ThreadSummary } from '@morgan/protocol'

/** What the mail screen lists: the Inbox of every mailbox, or one agent's mailbox. */
export type View = { kind: 'inbox'; tab: 'needs' | 'all' } | { kind: 'agent'; agent: string; tab: 'open' | 'all' }

export const INBOX: View = { kind: 'inbox', tab: 'needs' }

export const mailboxOf = (agent: string): View => ({ kind: 'agent', agent, tab: 'open' })

/** The threads a view lists, latest first, as the daemon sends them. */
export function shown(threads: ThreadSummary[], view: View): ThreadSummary[] {
  if (view.kind === 'inbox') return view.tab === 'needs' ? threads.filter((one) => one.needsYou) : threads
  const mine = threads.filter((one) => one.thread.agentId === view.agent)
  return view.tab === 'open' ? mine.filter((one) => one.thread.resolvedAt == null) : mine
}

/** Threads waiting on the person, in all mailboxes or in one. */
export const needsCount = (threads: ThreadSummary[], agent?: string) =>
  threads.filter((one) => one.needsYou && (agent == null || one.thread.agentId === agent)).length

/** Mailboxes with a thread waiting on the person: they show the orange dot. */
export const needing = (threads: ThreadSummary[]): ReadonlySet<string> =>
  new Set(threads.filter((one) => one.needsYou).map((one) => one.thread.agentId))

/** Who wrote: "You", or the agent's name. */
export const sender = (author: Author) => (author.kind === 'person' ? 'You' : author.name)

const DAY = 24 * 60 * 60 * 1000

const startOfDay = (at: number) => {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

const shortDate = (at: number) => new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })

/** The time of a message: the hour today, the date before. */
export function stamp(at: number, now: number = Date.now()): string {
  if (at >= startOfDay(now)) return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return shortDate(at)
}

/** "Today", "Yesterday" or the date: how All groups its threads. */
export function dayOf(at: number, now: number = Date.now()): string {
  const today = startOfDay(now)
  if (at >= today) return 'Today'
  if (at >= today - DAY) return 'Yesterday'
  return shortDate(at)
}

export interface Group { label: string; threads: ThreadSummary[] }

/** Threads under their day, in the order they came. */
export function groups(threads: ThreadSummary[], now: number = Date.now()): Group[] {
  const out: Group[] = []
  for (const one of threads) {
    const label = dayOf(one.last.createdAt, now)
    const group = out.at(-1)
    if (group?.label === label) group.threads.push(one)
    else out.push({ label, threads: [one] })
  }
  return out
}

/** The agent of a mailbox, by id. */
export const agentOf = (agents: Agent[], id: string | undefined) => agents.find((agent) => agent.id === id) ?? null

/** The first lines of a message, as one line, for a list. */
export const preview = (body: string) => body.replace(/[#>*_`~-]+/g, ' ').replace(/\s+/g, ' ').trim()

/** A form field's text; a file field reads as nothing. */
export function valueOf(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}
