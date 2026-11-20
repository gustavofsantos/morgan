import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise } from 'xstate'
import { retryDelay, SAVE_WINDOW_MS, saveMachine } from './saveMachine'

/** A flush that records each call and settles when the test says so. */
function controlledFlush() {
  const calls: { resolve: () => void; reject: (error: Error) => void }[] = []
  const actor = fromPromise<void>(
    () => new Promise<void>((resolve, reject) => calls.push({ resolve, reject })),
  )
  return { actor, calls }
}

function start(flush = controlledFlush()) {
  const actor = createActor(saveMachine.provide({ actors: { flush: flush.actor } }))
  actor.start()
  return { actor, calls: flush.calls }
}

/** Settles pending promise callbacks so the machine sees a flush finish. */
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('save machine', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends a burst of changes inside one window as one save', async () => {
    const { actor, calls } = start()
    for (let i = 0; i < 20; i++) {
      actor.send({ type: 'CHANGED' })
      await vi.advanceTimersByTimeAsync(4)
    }
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    expect(calls).toHaveLength(1)
  })

  it('does not save before the window closes', async () => {
    const { actor, calls } = start()
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS - 1)
    expect(calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toHaveLength(1)
  })

  it('throttles a long drag: saves about once per window, not only at the end', async () => {
    const { actor, calls } = start()
    for (let t = 0; t < 1000; t += 10) {
      actor.send({ type: 'CHANGED' })
      await vi.advanceTimersByTimeAsync(10)
      calls.forEach((call) => call.resolve())
    }
    expect(calls.length).toBeGreaterThanOrEqual(8)
    expect(calls.length).toBeLessThanOrEqual(11)
  })

  it('keeps one save in flight and sends changes made meanwhile in the next one', async () => {
    const { actor, calls } = start()
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS * 5)
    expect(calls).toHaveLength(1)

    calls[0].resolve()
    await settle()
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    expect(calls).toHaveLength(2)
    calls[1].resolve()
    await settle()
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('goes back to idle when nothing changed during the save', async () => {
    const { actor, calls } = start()
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    calls[0].resolve()
    await settle()
    expect(actor.getSnapshot().value).toBe('idle')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls).toHaveLength(1)
  })

  it('reports a failed save without blocking and retries on its own with backoff', async () => {
    const { actor, calls } = start()
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    calls[0].reject(new Error('database is locked'))
    await settle()
    expect(actor.getSnapshot().value).toBe('failed')
    expect(actor.getSnapshot().context.error).toBe('database is locked')

    // A change during the failure does not wait on anything and does not skip the backoff.
    actor.send({ type: 'CHANGED' })
    await vi.advanceTimersByTimeAsync(retryDelay(1) - 1)
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toHaveLength(2)

    calls[1].reject(new Error('still locked'))
    await settle()
    await vi.advanceTimersByTimeAsync(retryDelay(2))
    expect(calls).toHaveLength(3)

    calls[2].resolve()
    await settle()
    expect(actor.getSnapshot().context).toMatchObject({ error: null, failures: 0 })
  })

  it('caps the retry delay', () => {
    expect(retryDelay(1)).toBe(500)
    expect(retryDelay(2)).toBe(1000)
    expect(retryDelay(50)).toBe(10_000)
  })
})

describe('save machine change source', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts a save when the provided changes source reports a change, and stops listening on stop', async () => {
    let report: () => void = () => {}
    const stop = vi.fn()
    const flush = controlledFlush()
    const actor = createActor(saveMachine.provide({
      actors: {
        flush: flush.actor,
        changes: fromCallback(({ sendBack }) => {
          report = () => sendBack({ type: 'CHANGED' })
          return stop
        }),
      },
    })).start()
    report()
    await vi.advanceTimersByTimeAsync(SAVE_WINDOW_MS)
    expect(flush.calls).toHaveLength(1)
    actor.stop()
    expect(stop).toHaveBeenCalledTimes(1)
  })
})
