import type { Event, Work } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { busyBoards, editingNotes, ended, reconcile, started, summary, wrote } from './works'

const work = (id: string, endedAt: number | null = null): Work =>
  ({ id, board: 'b', author: { kind: 'agent', name: 'Cursor' }, startedAt: 1, endedAt })

const event = (change: string, workId: string | null, notes: string[]): Event => ({
  seq: 1, boards: ['b'], notes, lines: [], tasks: [], addenda: [], mailboxes: [], projects: [],
  change: { id: change, address: '', author: { kind: 'agent', name: 'Cursor' }, connection: null, startedAt: 1, reverts: null, work: workId },
})

describe('agents works', () => {
  it('follows a work from start to end', () => {
    let tracking = started({}, work('w'))
    expect(started(tracking, work('w'))).toBe(tracking)
    expect(started(tracking, work('x', 5))).toBe(tracking)
    tracking = wrote(tracking, event('c1', 'w', ['n1']))
    tracking = wrote(tracking, event('c2', 'w', ['n1', 'n2']))
    expect(wrote(tracking, event('c3', null, ['n3']))).toBe(tracking)
    expect(wrote(tracking, event('c3', 'other', ['n3']))).toBe(tracking)
    expect([...editingNotes(tracking)]).toEqual(['n1', 'n2'])
    expect([...busyBoards(tracking)]).toEqual(['b'])
    expect(summary(tracking.w)).toBe('Cursor changed 2 notes')
    expect(ended(tracking, 'w')).toEqual({})
  })

  it('words the banner by what changed', () => {
    const base = { work: work('w'), notes: [], changes: [] }
    expect(summary(base)).toBeNull()
    expect(summary({ ...base, changes: ['c'] })).toBe('Cursor changed the board')
    expect(summary({ ...base, changes: ['c'], notes: ['n'] })).toBe('Cursor changed 1 note')
    expect(summary({ ...base, work: { ...work('w'), author: { kind: 'person' } }, changes: ['c'] })).toBe('An agent changed the board')
  })

  it('keeps what it knew of works still open', () => {
    const tracking = wrote(started({}, work('w')), event('c1', 'w', ['n1']))
    const next = reconcile(tracking, [work('w'), work('v')])
    expect(next.w.notes).toEqual(['n1'])
    expect(Object.keys(next)).toEqual(['w', 'v'])
    expect(reconcile(tracking, [])).toEqual({})
  })
})
