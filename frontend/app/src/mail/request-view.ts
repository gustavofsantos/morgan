import type { ApprovalRequest, Message } from '@morgan/protocol'

/** The words a request would write, when its payload says them plainly: a string, or a body, text or comment field. */
export function textOf(payload: unknown): string | null {
  if (typeof payload === 'string') return payload
  if (payload == null || typeof payload !== 'object') return null
  const fields = payload as Record<string, unknown>
  for (const name of ['body', 'text', 'comment', 'message']) {
    const value = fields[name]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return 'input' in fields ? textOf(fields.input) : null
}

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

function within(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`
  return `${Math.round(ms / HOUR)} h`
}

const STATES: Record<ApprovalRequest['state'], (request: ApprovalRequest, now: number) => string> = {
  parked: (request, now) => (request.expiresAt > now ? `Parked · expires in ${within(request.expiresAt - now)}` : 'Parked · expiring'),
  approved: () => 'Approved · the runner executes it next',
  claimed: (request) => `Claimed by ${request.claim?.runner ?? 'a runner'}`,
  executed: (request) => (request.outcome == null ? 'Executed' : `Executed · ${request.outcome}`),
  failed: (request) => (request.outcome == null ? 'Failed' : `Failed · ${request.outcome}`),
  rejected: () => 'Rejected',
  expired: () => 'Expired',
}

/** Where the request stands, in a few words; `now` is the clock unless a test gives one. */
export function stateOf(request: ApprovalRequest, now: number = Date.now()): string {
  return STATES[request.state](request, now)
}

/** `sha256 4f1c…e09a`: enough of the hash to tell two payloads apart. */
export function shortHash(hash: string): string {
  const hex = hash.replace(/^sha256:/, '')
  return `sha256 ${hex.slice(0, 4)}…${hex.slice(-4)}`
}

export type Entry = { kind: 'message'; message: Message } | { kind: 'request'; request: ApprovalRequest }

/** Messages and requests in the order they happened. */
export function timeline(messages: Message[], requests: ApprovalRequest[]): Entry[] {
  const entries: Entry[] = [
    ...messages.map((message) => ({ kind: 'message' as const, message })),
    ...requests.map((request) => ({ kind: 'request' as const, request })),
  ]
  const at = (entry: Entry) => (entry.kind === 'message' ? entry.message.createdAt : entry.request.createdAt)
  return entries.toSorted((a, b) => at(a) - at(b))
}
