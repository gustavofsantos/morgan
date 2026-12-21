import type { ThreadSummary } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { dayOf, groups, INBOX, mailboxOf, needing, needsCount, preview, sender, shown, stamp, valueOf } from './views'

const NOW = new Date(2026, 11, 18, 15, 0).getTime()
const HOUR = 3_600_000

function summary(id: string, agent: string, at: number, needsYou: boolean, resolved = false): ThreadSummary {
  const thread = { id, address: '', agentId: agent, subject: id, forwardedFrom: null, createdAt: at, resolvedAt: resolved ? at : null, seen: null }
  const last = { id: `m-${id}`, address: '', threadId: id, agentId: agent, author: { kind: 'person' as const }, body: 'b', createdAt: at }
  return { thread, mailbox: agent, last, count: 1, needsYou, parked: 0 }
}

const threads = [
  summary('a', 'billing', NOW - HOUR, true),
  summary('b', 'triage', NOW - 2 * HOUR, false),
  summary('c', 'billing', NOW - 20 * HOUR, false, true),
  summary('d', 'billing', NOW - 60 * HOUR, true),
]

describe('mail views', () => {
  it('lists what each tab asks for', () => {
    expect(shown(threads, INBOX).map((one) => one.thread.id)).toEqual(['a', 'd'])
    expect(shown(threads, { kind: 'inbox', tab: 'all' })).toHaveLength(4)
    expect(shown(threads, mailboxOf('billing')).map((one) => one.thread.id)).toEqual(['a', 'd'])
    expect(shown(threads, { kind: 'agent', agent: 'billing', tab: 'all' })).toHaveLength(3)
  })

  it('counts what needs the person, in all mailboxes or one', () => {
    expect(needsCount(threads)).toBe(2)
    expect(needsCount(threads, 'triage')).toBe(0)
    expect([...needing(threads)]).toEqual(['billing'])
  })

  it('groups All by day and stamps today with the hour', () => {
    expect(groups(threads, NOW).map((group) => [group.label, group.threads.length])).toEqual([['Today', 2], ['Yesterday', 1], ['Dec 16', 1]])
    expect(dayOf(NOW - 60 * HOUR, NOW)).toBe('Dec 16')
    expect(stamp(NOW - HOUR, NOW)).toBe('14:00')
    expect(stamp(NOW - 30 * HOUR, NOW)).toBe('Dec 17')
  })

  it('names who wrote and previews a message as one line', () => {
    expect(sender({ kind: 'person' })).toBe('You')
    expect(sender({ kind: 'agent', name: 'Agent A' })).toBe('Agent A')
    expect(preview('# Done\n\n- **PR** opened\n`x`')).toBe('Done PR opened x')
    const form = new FormData()
    form.set('a', 'text')
    expect(valueOf(form, 'a')).toBe('text')
    expect(valueOf(form, 'b')).toBe('')
  })
})
