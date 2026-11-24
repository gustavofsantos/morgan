import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { TerminalProgram } from './core'
import { removeQuestion, removeTerminalMachine, type RemoveTerminalCalls, type Removal } from './removeTerminal'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const CLAUDE: TerminalProgram = { id: 'terminal-storefront', title: 'storefront', program: 'claude' }
const removal: Removal = { nodeIds: ['node-terminal', 'node-note'], connectionIds: ['edge-1'] }

function start(programs: RemoveTerminalCalls['programs']) {
  const calls = { programs: vi.fn(programs), stop: vi.fn(() => Promise.reject(new Error('the terminal is not running'))) }
  const actor = createActor(removeTerminalMachine, { input: { calls } }).start()
  const removed: Removal[] = []
  actor.on('remove', ({ removal: what }) => removed.push(what))
  return { actor, calls, removed }
}

describe('removing terminal nodes', () => {
  it('removes and stops a terminal at its prompt without asking', async () => {
    const { actor, calls, removed } = start(() => Promise.resolve([]))
    actor.send({ type: 'REMOVE', removal, terminals: ['terminal-storefront'] })
    await flush()
    expect(calls.programs).toHaveBeenCalledWith(['terminal-storefront'])
    expect(removed).toEqual([removal])
    expect(calls.stop).toHaveBeenCalledWith('terminal-storefront')
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('asks first while a program runs, and Cancel keeps everything', async () => {
    const { actor, calls, removed } = start(() => Promise.resolve([CLAUDE]))
    actor.send({ type: 'REMOVE', removal, terminals: ['terminal-storefront'] })
    await flush()
    expect(actor.getSnapshot().value).toBe('asking')
    expect(actor.getSnapshot().context.busy).toEqual([CLAUDE])
    actor.send({ type: 'CANCEL' })
    expect(removed).toEqual([])
    expect(calls.stop).not.toHaveBeenCalled()
    expect(actor.getSnapshot().context.terminals).toEqual([])
  })

  it('removes and stops once confirmed', async () => {
    const { actor, calls, removed } = start(() => Promise.resolve([CLAUDE]))
    actor.send({ type: 'REMOVE', removal, terminals: ['terminal-storefront', 'terminal-checkout'] })
    await flush()
    actor.send({ type: 'CONFIRM' })
    expect(removed).toEqual([removal])
    expect(calls.stop.mock.calls).toEqual([['terminal-storefront'], ['terminal-checkout']])
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('goes ahead when the core cannot say what runs', async () => {
    const { actor, removed } = start(() => Promise.reject(new Error('no core')))
    actor.send({ type: 'REMOVE', removal, terminals: ['terminal-storefront'] })
    await flush()
    expect(removed).toEqual([removal])
  })

  it('asks about the one program by name, or counts them', () => {
    expect(removeQuestion([CLAUDE], 1)).toBe('Stop claude and remove the terminal?')
    expect(removeQuestion([CLAUDE], 2)).toBe('Stop claude and remove the terminals?')
    expect(removeQuestion([CLAUDE, { ...CLAUDE, id: 't2', program: 'vim' }], 2)).toBe('Stop 2 programs and remove the terminals?')
  })
})
