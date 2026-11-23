import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { removalMessage, removalToastMachine, TOAST_MS } from './removalToast'

const removal = { nodes: ['n1'], connections: [], notes: ['c1'] }

afterEach(() => vi.useRealTimers())

describe('removal toast', () => {
  it('shows after a removal, hides after a while, and keeps the removal for ⌘Z', () => {
    vi.useFakeTimers()
    const actor = createActor(removalToastMachine).start()
    actor.send({ type: 'REMOVED', removal, message: 'Note deleted' })
    expect(actor.getSnapshot().matches('shown')).toBe(true)
    expect(actor.getSnapshot().context.message).toBe('Note deleted')
    vi.advanceTimersByTime(TOAST_MS)
    expect(actor.getSnapshot().matches('hidden')).toBe(true)
    expect(actor.getSnapshot().context.last).toEqual(removal)
  })

  it('forgets the removal once undone, and hides on dismiss', () => {
    const actor = createActor(removalToastMachine).start()
    actor.send({ type: 'REMOVED', removal, message: 'Note deleted' })
    actor.send({ type: 'DISMISS' })
    expect(actor.getSnapshot().matches('hidden')).toBe(true)
    actor.send({ type: 'REMOVED', removal, message: 'Note deleted' })
    actor.send({ type: 'UNDONE' })
    expect(actor.getSnapshot().context.last).toBeNull()
    expect(actor.getSnapshot().matches('hidden')).toBe(true)
  })

  it('says what was removed', () => {
    expect(removalMessage(['shape'], 0)).toBe('Shape removed from board')
    expect(removalMessage(['shape', 'shape', 'shape'], 0)).toBe('3 shapes removed from board')
    expect(removalMessage(['shape', 'doc'], 0)).toBe('2 items removed from board')
    expect(removalMessage(['text'], 0)).toBe('Text removed from board')
    expect(removalMessage(['text', 'text'], 0)).toBe('2 text items removed from board')
    expect(removalMessage(['text', 'shape'], 0)).toBe('2 items removed from board')
    expect(removalMessage(['postit'], 0)).toBe('Note deleted')
    expect(removalMessage(['postit', 'postit'], 1)).toBe('2 notes deleted')
    expect(removalMessage(['doc'], 0)).toBe('Document removed from board')
    expect(removalMessage(['doc', 'doc'], 0)).toBe('2 documents removed from board')
    expect(removalMessage(['postit', 'doc'], 0)).toBe('1 note deleted, 1 document removed')
    expect(removalMessage(['postit', 'postit', 'doc', 'doc'], 0)).toBe('2 notes deleted, 2 documents removed')
    expect(removalMessage([], 1)).toBe('Connection removed')
    expect(removalMessage([], 2)).toBe('2 connections removed')
  })
})

describe('removal messages for sessions', () => {
  it('says a session left the board', () => {
    expect(removalMessage(['session'], 0)).toBe('Session removed from board')
    expect(removalMessage(['session', 'session'], 0)).toBe('2 sessions removed from board')
  })
})
