import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import { activityTabsMachine, tabAfterKey } from './activityTabs'

describe('activity tabs', () => {
  it('starts on Changes', () => {
    expect(createActor(activityTabsMachine).start().getSnapshot().context.tab).toBe('changes')
  })

  it('moves with the arrows, wrapping at both ends, and jumps with Home and End', () => {
    expect(tabAfterKey('changes', 'ArrowRight')).toBe('context')
    expect(tabAfterKey('context', 'ArrowRight')).toBe('changes')
    expect(tabAfterKey('changes', 'ArrowLeft')).toBe('context')
    expect(tabAfterKey('context', 'ArrowLeft')).toBe('changes')
    expect(tabAfterKey('context', 'Home')).toBe('changes')
    expect(tabAfterKey('changes', 'End')).toBe('context')
    expect(tabAfterKey('changes', 'ArrowDown')).toBeNull()
    expect(tabAfterKey('changes', 'a')).toBeNull()
  })

  it('selects by click or key and ignores other keys', () => {
    const actor = createActor(activityTabsMachine).start()
    actor.send({ type: 'KEY', key: 'ArrowRight' })
    expect(actor.getSnapshot().context.tab).toBe('context')
    actor.send({ type: 'KEY', key: 'Enter' })
    expect(actor.getSnapshot().context.tab).toBe('context')
    actor.send({ type: 'SELECT', tab: 'changes' })
    expect(actor.getSnapshot().context.tab).toBe('changes')
  })
})

it('adds Terminal to keyboard navigation only for coding sessions', () => {
  const librarian = createActor(activityTabsMachine).start()
  librarian.send({ type: 'SELECT', tab: 'terminal' })
  expect(librarian.getSnapshot().context.tab).toBe('changes')

  const engineer = createActor(activityTabsMachine, { input: { terminal: true } }).start()
  engineer.send({ type: 'KEY', key: 'End' })
  expect(engineer.getSnapshot().context.tab).toBe('terminal')
  engineer.send({ type: 'KEY', key: 'ArrowRight' })
  expect(engineer.getSnapshot().context.tab).toBe('changes')
})
