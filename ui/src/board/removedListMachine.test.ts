import { describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise } from 'xstate'
import type { RemovedItem } from './core'
import { removedListMachine } from './removedListMachine'

const note: RemovedItem = { node_id: 'n1', content_id: 'c1', kind: 'postit', title: 'call the courier', removed_at: 2 }

function start(list: () => Promise<RemovedItem[]>, restore: (input: { boardId: string; nodeId: string }) => Promise<void> = async () => undefined) {
  const restoreSpy = vi.fn(restore)
  const actor = createActor(
    removedListMachine.provide({
      actors: {
        list: fromPromise(() => list()),
        restore: fromPromise(({ input }) => restoreSpy(input)),
      },
    }),
    { input: { boardId: 'b1' } },
  ).start()
  return { actor, restoreSpy }
}

const idle = (actor: ReturnType<typeof start>['actor']) =>
  vi.waitFor(() => expect(actor.getSnapshot().matches({ open: 'idle' })).toBe(true))

describe('removed list', () => {
  it('loads when opened, restores an item, and loads again', async () => {
    let items = [note]
    const { actor, restoreSpy } = start(async () => items)
    actor.send({ type: 'OPEN' })
    await idle(actor)
    expect(actor.getSnapshot().context.items).toEqual([note])

    items = []
    actor.send({ type: 'RESTORE', nodeId: 'n1' })
    expect(actor.getSnapshot().context.restoring).toBe('n1')
    await vi.waitFor(() => expect(actor.getSnapshot().context.items).toEqual([]))
    expect(restoreSpy).toHaveBeenCalledWith({ boardId: 'b1', nodeId: 'n1' })
    actor.send({ type: 'CLOSE' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
  })

  it('shows a failed list or restore', async () => {
    const { actor } = start(async () => { throw new Error('store locked') })
    actor.send({ type: 'OPEN' })
    await idle(actor)
    expect(actor.getSnapshot().context.error).toContain('store locked')

    const second = start(async () => [note], async () => { throw new Error('not removed') })
    second.actor.send({ type: 'OPEN' })
    await idle(second.actor)
    second.actor.send({ type: 'RESTORE', nodeId: 'n1' })
    await vi.waitFor(() => expect(second.actor.getSnapshot().context.error).toContain('not removed'))
    expect(second.actor.getSnapshot().context.restoring).toBeNull()
  })
})
