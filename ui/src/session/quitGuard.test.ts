import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import { quitGuardMachine, type QuitHold } from './quitGuard'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function start(quit: () => Promise<unknown> = () => new Promise(() => {})) {
  let hold: (held: QuitHold) => void = () => {}
  const stop = vi.fn()
  const actor = createActor(quitGuardMachine, { input: { listen: (handler) => { hold = handler; return stop }, quit: vi.fn(quit) } }).start()
  return { actor, hold: (runs: number, terminals: QuitHold['terminals'] = []) => hold({ runs, terminals }), stop }
}

describe('quit guard', () => {
  it('stays out of the way until the shell holds a quit back', () => {
    expect(start().actor.getSnapshot().value).toBe('idle')
  })

  it('asks with the running sessions and busy terminals, and keeping closes the question', () => {
    const { actor, hold } = start()
    const claude = { id: 't1', title: 'storefront', program: 'claude' }
    hold(2, [claude])
    expect(actor.getSnapshot().value).toBe('asking')
    expect(actor.getSnapshot().context.held).toEqual({ runs: 2, terminals: [claude] })
    actor.send({ type: 'KEEP' })
    expect(actor.getSnapshot().value).toBe('idle')
    hold(1)
    expect(actor.getSnapshot().value).toBe('asking')
  })

  it('asks the shell to quit when confirmed, and asks again with the reason if that fails', async () => {
    const { actor, hold } = start(() => Promise.reject('The session did not stop.'))
    hold(1)
    actor.send({ type: 'QUIT' })
    expect(actor.getSnapshot().value).toBe('quitting')
    await flush()
    expect(actor.getSnapshot().value).toBe('asking')
    expect(actor.getSnapshot().context.error).toBe('The session did not stop.')
  })

  it('stops listening when it is stopped', () => {
    const { actor, stop } = start()
    actor.stop()
    expect(stop).toHaveBeenCalled()
  })
})
