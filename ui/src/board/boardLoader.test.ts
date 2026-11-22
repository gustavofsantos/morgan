import { describe, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise } from 'xstate'
import { boardLoaderMachine, HOME_FAILED, HOME_OPEN_FAILED, NOT_IN_TAURI, SWITCH_FAILED, type Loaded } from './boardLoader'
import type { BoardReplicas } from './replicas'

const loaded: Loaded = { replicas: {} as BoardReplicas, cursor: 7 }

describe('board loader machine', () => {
  it('loads, then syncs from the loaded cursor and stops syncing when stopped', async () => {
    const stopSync = vi.fn()
    const sync = vi.fn<(input: { cursor: number }) => void>()
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async (): Promise<Loaded> => loaded),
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
      actors: { load: fromPromise(async (): Promise<Loaded> => { throw new Error("boom") }) },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('failed')).toBe(true))
    expect(actor.getSnapshot().context.error).toContain('boom')
  })

  it('fails without loading outside the app', () => {
    const load = vi.fn()
    const actor = createActor(boardLoaderMachine.provide({
      guards: { insideApp: () => false },
      actors: { load: fromPromise(async (): Promise<Loaded> => { load(); return loaded }) },
    })).start()
    expect(actor.getSnapshot().matches('failed')).toBe(true)
    expect(actor.getSnapshot().context.error).toBe(NOT_IN_TAURI)
    expect(load).not.toHaveBeenCalled()
  })

  it('stores the current board, then loads the one switched to', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const second = { id: 'second' } as unknown as BoardReplicas
    const order: string[] = []
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async ({ input }): Promise<Loaded> => {
          order.push(`load ${input.boardId ?? 'launch'}`)
          return { replicas: input.boardId ? second : first, cursor: 1 }
        }),
        flush: fromPromise(async ({ input }): Promise<void> => {
          order.push(`flush ${(input.replicas as unknown as { id: string }).id}`)
        }),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

    actor.send({ type: 'SWITCH', boardId: 'summer-sale' })

    await vi.waitFor(() => expect(actor.getSnapshot().context.replicas).toBe(second))
    expect(order).toEqual(['load launch', 'flush first', 'load summer-sale'])
    expect(actor.getSnapshot().matches('ready')).toBe(true)
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('stays on the current board when the board to open fails', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async ({ input }): Promise<Loaded> => {
          if (input.boardId) throw new Error('gone')
          return { replicas: first, cursor: 1 }
        }),
        flush: fromPromise(async (): Promise<void> => undefined),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

    actor.send({ type: 'SWITCH', boardId: 'missing' })

    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toBe(SWITCH_FAILED))
    expect(actor.getSnapshot().matches('ready')).toBe(true)
    expect(actor.getSnapshot().context.replicas).toBe(first)
  })

  it('does not switch when unsaved edits cannot be stored first', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const load = vi.fn()
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async ({ input }): Promise<Loaded> => {
          load(input.boardId)
          return { replicas: first, cursor: 1 }
        }),
        flush: fromPromise(async (): Promise<void> => { throw new Error('store busy') }),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

    actor.send({ type: 'SWITCH', boardId: 'summer-sale' })

    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toBe(SWITCH_FAILED))
    expect(load).toHaveBeenCalledTimes(1)
    expect(actor.getSnapshot().context.replicas).toBe(first)
  })

  it('stores the board, stops syncing it, and shows Home', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const stopSync = vi.fn()
    const flush = vi.fn()
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async (): Promise<Loaded> => ({ replicas: first, cursor: 1 })),
        flush: fromPromise(async ({ input }): Promise<void> => {
          flush((input.replicas as unknown as { id: string }).id)
        }),
        sync: fromCallback(() => stopSync),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

    actor.send({ type: 'HOME' })

    await vi.waitFor(() => expect(actor.getSnapshot().matches('home')).toBe(true))
    expect(flush).toHaveBeenCalledWith('first')
    expect(stopSync).toHaveBeenCalledTimes(1)
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('stays on the board when the edits cannot be stored on the way to Home', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async (): Promise<Loaded> => ({ replicas: first, cursor: 1 })),
        flush: fromPromise(async (): Promise<void> => { throw new Error('store busy') }),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

    actor.send({ type: 'HOME' })

    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toBe(HOME_FAILED))
    expect(actor.getSnapshot().matches('ready')).toBe(true)
    expect(actor.getSnapshot().context.replicas).toBe(first)
  })

  it('moves between Whiteboards and Knowledge, and opens a board from Knowledge', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async (): Promise<Loaded> => ({ replicas: first, cursor: 1 })),
        flush: fromPromise(async (): Promise<void> => undefined),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'HOME' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('home')).toBe(true))

    actor.send({ type: 'KNOWLEDGE' })
    expect(actor.getSnapshot().matches('knowledge')).toBe(true)
    actor.send({ type: 'HOME' })
    expect(actor.getSnapshot().matches('home')).toBe(true)
    actor.send({ type: 'KNOWLEDGE' })
    actor.send({ type: 'SWITCH', boardId: 'summer-sale' })

    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.fromHome).toBe(false)
  })

  it('opens a board from Home, and comes back to Home with a notice when it fails', async () => {
    const first = { id: 'first' } as unknown as BoardReplicas
    const actor = createActor(boardLoaderMachine.provide({
      actors: {
        load: fromPromise(async ({ input }): Promise<Loaded> => {
          if (input.boardId === 'gone') throw new Error('gone')
          return { replicas: first, cursor: 1 }
        }),
        flush: fromPromise(async (): Promise<void> => undefined),
        sync: fromCallback(() => undefined),
      },
    })).start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    actor.send({ type: 'HOME' })
    await vi.waitFor(() => expect(actor.getSnapshot().matches('home')).toBe(true))

    actor.send({ type: 'SWITCH', boardId: 'gone' })

    await vi.waitFor(() => expect(actor.getSnapshot().matches('home')).toBe(true))
    expect(actor.getSnapshot().context.error).toBe(HOME_OPEN_FAILED)

    actor.send({ type: 'SWITCH', boardId: 'summer-sale' })

    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(actor.getSnapshot().context.error).toBe('')
  })
})
