import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { elementBindingMachine } from './elementBinding'

describe('element binding machine', () => {
  it('binds on attach, cleans up on detach, and re-binds for a new element', () => {
    const cleanup = vi.fn()
    const bind = vi.fn<(element: HTMLElement) => () => void>(() => cleanup)
    const actor = createActor(elementBindingMachine, { input: { bind } }).start()
    expect(bind).not.toHaveBeenCalled()

    const first = {} as HTMLElement
    actor.send({ type: 'ATTACH', element: first })
    expect(bind).toHaveBeenCalledExactlyOnceWith(first)

    const second = {} as HTMLElement
    actor.send({ type: 'ATTACH', element: second })
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(bind).toHaveBeenLastCalledWith(second)

    actor.send({ type: 'DETACH' })
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('cleans up when the actor stops (unmount)', () => {
    const cleanup = vi.fn()
    const actor = createActor(elementBindingMachine, { input: { bind: () => cleanup } }).start()
    actor.send({ type: 'ATTACH', element: {} as HTMLElement })
    actor.stop()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})
