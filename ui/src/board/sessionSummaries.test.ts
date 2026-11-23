import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '../session/sessionCore'
import { mergeSummaries, runLabel, sessionSummariesMachine } from './sessionSummaries'

const summary = (id: string, state: SessionSummary['state'] = 'idle', title = id): SessionSummary => ({ id, title, state })

describe('run label', () => {
  it('names each run state; idle and completed sessions are ready', () => {
    expect(runLabel('running')).toBe('Running')
    expect(runLabel('stopped')).toBe('Stopped')
    expect(runLabel('failed')).toBe('Failed')
    expect(runLabel('paused')).toBe('Paused')
    expect(runLabel('idle')).toBe('Ready')
    expect(runLabel('completed')).toBe('Ready')
    expect(runLabel(undefined)).toBe('Ready')
  })
})

describe('merging summaries', () => {
  it('keeps the same objects, and the same record, when nothing changed', () => {
    const current = { a: summary('a'), b: summary('b') }
    expect(mergeSummaries(current, [summary('a'), summary('b')])).toBe(current)
  })

  it('replaces a changed session and drops one that is gone', () => {
    const current = { a: summary('a'), b: summary('b') }
    const next = mergeSummaries(current, [summary('a', 'running')])
    expect(next).toEqual({ a: summary('a', 'running') })
  })

  it('keeps an unchanged session object when another one changes', () => {
    const current = { a: summary('a'), b: summary('b') }
    const next = mergeSummaries(current, [summary('a'), summary('b', 'stopped')])
    expect(next['a']).toBe(current.a)
    expect(next['b']?.state).toBe('stopped')
  })
})

describe('session summaries machine', () => {
  function start(ids: () => string[], read: (ids: string[]) => Promise<SessionSummary[]>, intervalMs = 20) {
    let notify = () => {}
    const unsubscribe = vi.fn()
    const actor = createActor(sessionSummariesMachine, {
      input: { read, sessionIds: ids, subscribe: (listener) => { notify = listener; return unsubscribe }, intervalMs },
    })
    actor.start()
    return { actor, notify: () => notify(), unsubscribe }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('reads the sessions on the board at start, and reads nothing for a board without sessions', async () => {
    const read = vi.fn(async (ids: string[]) => ids.map((id) => summary(id, 'running')))
    const empty = start(() => [], read)
    await settle()
    expect(read).not.toHaveBeenCalled()
    empty.actor.stop()

    const { actor } = start(() => ['a'], read)
    await settle()
    expect(read).toHaveBeenCalledWith(['a'])
    expect(actor.getSnapshot().context.summaries['a']?.state).toBe('running')
    actor.stop()
  })

  it('reads again when a session node appears, and polls for run changes', async () => {
    let ids = ['a']
    let state: SessionSummary['state'] = 'running'
    const read = vi.fn(async (wanted: string[]) => wanted.map((id) => summary(id, state)))
    const { actor, notify } = start(() => ids, read)
    await settle()
    ids = ['a', 'b']
    notify()
    await settle()
    expect(read).toHaveBeenLastCalledWith(['a', 'b'])
    state = 'stopped'
    await vi.waitFor(() => expect(actor.getSnapshot().context.summaries['a']?.state).toBe('stopped'))
    actor.stop()
  })

  it('reads a session that appears while a read is in flight as soon as that read ends, not a tick later', async () => {
    let ids = ['a']
    let finish: (summaries: SessionSummary[]) => void = () => {}
    const read = vi.fn((wanted: string[]) => wanted.length === 1
      ? new Promise<SessionSummary[]>((resolve) => { finish = resolve })
      : Promise.resolve(wanted.map((id) => summary(id))))
    const { actor, notify } = start(() => ids, read, 60_000)
    await settle()
    ids = ['a', 'b']
    notify()
    finish([summary('a')])
    await vi.waitFor(() => expect(actor.getSnapshot().context.summaries['b']).toBeDefined())
    expect(read).toHaveBeenLastCalledWith(['a', 'b'])
    actor.stop()
  })

  it('does not re-read for a board change that leaves the sessions alone, and keeps going after a failed read', async () => {
    let fail = true
    const read = vi.fn(async (wanted: string[]) => {
      if (fail) throw new Error('offline')
      return wanted.map((id) => summary(id))
    })
    const { actor, notify, unsubscribe } = start(() => ['a'], read)
    await settle()
    fail = false
    await vi.waitFor(() => expect(actor.getSnapshot().context.summaries['a']).toBeDefined())
    const calls = read.mock.calls.length
    notify()
    expect(read.mock.calls.length).toBe(calls)
    actor.stop()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
