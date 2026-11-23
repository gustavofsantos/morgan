import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { SessionEvent, SessionSubscribe } from './sessionCore'
import { sessionWorkspaceMachine } from './sessionWorkspaceMachine'

function start() {
  let emit: (event: SessionEvent) => void = () => {}
  const unsubscribe = vi.fn()
  const subscribe = vi.fn<SessionSubscribe>((_id, onEvent) => { emit = onEvent; return unsubscribe })
  const send = vi.fn(() => Promise.resolve(null))
  const actor = createActor(sessionWorkspaceMachine, { input: { sessionId: 's1', subscribe, send, stop: () => Promise.resolve(null) } }).start()
  return { actor, subscribe, unsubscribe, send, emit: (event: SessionEvent) => emit(event) }
}

describe('session workspace', () => {
  it('starts collapsed, opens, and collapses by CLOSE or TOGGLE', () => {
    const { actor } = start()
    expect(actor.getSnapshot().value).toBe('collapsed')
    actor.send({ type: 'OPEN' })
    expect(actor.getSnapshot().value).toBe('open')
    actor.send({ type: 'CLOSE' })
    expect(actor.getSnapshot().value).toBe('collapsed')
    actor.send({ type: 'TOGGLE' })
    actor.send({ type: 'TOGGLE' })
    expect(actor.getSnapshot().value).toBe('collapsed')
  })

  it('keeps one subscription and the draft across collapsing and reopening', () => {
    const { actor, subscribe, unsubscribe } = start()
    const composer = actor.getSnapshot().children['composer']
    composer?.send({ type: 'TYPE', text: 'half-typed' })
    actor.send({ type: 'OPEN' })
    actor.send({ type: 'CLOSE' })
    actor.send({ type: 'OPEN' })
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(actor.getSnapshot().children['composer']?.getSnapshot().context.draft).toBe('half-typed')
  })

  it('keeps the selected activity tab across collapsing and reopening', () => {
    const { actor } = start()
    actor.send({ type: 'OPEN' })
    actor.getSnapshot().children['activity']?.send({ type: 'KEY', key: 'ArrowRight' })
    actor.send({ type: 'CLOSE' })
    actor.send({ type: 'OPEN' })
    expect(actor.getSnapshot().children['activity']?.getSnapshot().context.tab).toBe('context')
  })

  it('opens the activity view of a tool line that is activated, and keeps the lines open across collapsing', () => {
    const { actor } = start()
    actor.send({ type: 'OPEN' })
    const tools = actor.getSnapshot().children['tools']
    tools?.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    actor.send({ type: 'CLOSE' })
    actor.send({ type: 'OPEN' })
    expect(actor.getSnapshot().children['activity']?.getSnapshot().context.tab).toBe('context')
    expect(actor.getSnapshot().children['tools']?.getSnapshot().context.open).toEqual(['c1'])
    expect(actor.getSnapshot().children['tools']?.getSnapshot().context.current).toBe('c1')
  })

  it('keeps following the run while collapsed', () => {
    const { actor, emit } = start()
    actor.send({ type: 'OPEN' })
    actor.send({ type: 'CLOSE' })
    emit({ type: 'snapshot', state: 'running', items: [], partial: [], queued: [] })
    // The stream folds events once per frame; a hidden test environment flushes by timer.
    return new Promise<void>((resolve) => setTimeout(() => {
      expect(actor.getSnapshot().children['stream']?.getSnapshot().context.view.state).toBe('running')
      resolve()
    }, 400))
  })

  it('stops listening when the actor stops', () => {
    const { actor, unsubscribe } = start()
    actor.stop()
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('reads the changes only while the workspace is open', async () => {
    const readTurns = vi.fn(() => Promise.resolve([]))
    const actor = createActor(sessionWorkspaceMachine, {
      input: { sessionId: 's1', subscribe: () => () => {}, changes: { readTurns, readChanges: vi.fn(), intervalMs: 5 } },
    }).start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(readTurns).not.toHaveBeenCalled()
    actor.send({ type: 'OPEN' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(readTurns.mock.calls.length).toBeGreaterThan(1)
    actor.send({ type: 'CLOSE' })
    const seen = readTurns.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(readTurns.mock.calls.length).toBe(seen)
    actor.stop()
  })
})
