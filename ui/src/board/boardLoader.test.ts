import { describe, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise } from 'xstate'
import { boardLoaderMachine, NOT_IN_TAURI, type Loaded } from './boardLoader'
import type { BoardReplicas } from './replicas'

const loaded: Loaded = { replicas: {} as BoardReplicas, cursor: 7 }

describe('board loader machine', () => {
  it('loads, then syncs from the loaded cursor and stops syncing when stopped', async () => {
    const stopSync = vi.fn()
    const sync = vi.fn<(input: { cursor: number }) => void>()
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async () => loaded),
        sync: fromCallback(({ input }) => {
          sync(input)
          return stopSync
        }),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.replicas).toBe(loaded.replicas)
    expect(sync).toHaveBeenCalledWith(expect.objectContaining({ cursor: 7 }))
    actor.stop()
    expect(stopSync).toHaveBeenCalledTimes(1)
  })

  it('fails with a message when the load fails', async () => {
    const actor = createActor(boardLoaderMachine.provide({
      actors: { load: fromPromise<Loaded>(async () => { throw new Error('boom') }) },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('failed')).toBe(true))
    expect(actor.getSnapshot().context.error).toContain('boom')
  })

  it('fails without loading outside the app', () => {
    const load = vi.fn()
    const actor = createActor(boardLoaderMachine.provide({
      guards: { insideApp: () => false },
      actors: { load: fromPromise<Loaded>(async () => { load(); return loaded }) },
    })).start()
    expect(actor.getSnapshot().matches('failed')).toBe(true)
    expect(actor.getSnapshot().context.error).toBe(NOT_IN_TAURI)
    expect(load).not.toHaveBeenCalled()
  })
})
