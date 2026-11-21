import { createActor } from 'xstate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ItemTag, TagRef } from './core'
import { groupByTarget, tagIndexMachine, type TagIndexRead } from './tagIndex'

const tags: TagRef[] = [{ id: 'lp', path: 'ledger/posting' }]
const items: ItemTag[] = [{ target_id: 'doc', id: 'lp', path: 'ledger/posting' }]

/** Starts the machine with a fake read; each test drives the timer with `advance`. */
function start(read: (since: number | null) => Promise<TagIndexRead>) {
  const actor = createActor(tagIndexMachine, { input: { read, intervalMs: 500 } })
  actor.start()
  return { actor, context: () => actor.getSnapshot().context }
}

const advance = () => vi.advanceTimersByTimeAsync(500)

describe('tag index machine', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('loads the tags and each item tags, grouped by target', async () => {
    const read = vi.fn(async () => ({ seq: 4, tags, items }))
    const { context } = start(read)
    await advance()
    expect(read).toHaveBeenCalledWith(null)
    expect(context()).toMatchObject({ seq: 4, tags, tagsByTarget: { doc: [{ id: 'lp', path: 'ledger/posting' }] } })
  })

  it('reads again only with the last sequence it saw, and keeps the same objects when nothing moved', async () => {
    const read = vi
      .fn<(since: number | null) => Promise<TagIndexRead>>()
      .mockResolvedValueOnce({ seq: 4, tags, items })
      .mockResolvedValueOnce({ seq: 5, tags: [...tags], items: [...items] })
    const { context } = start(read)
    await advance()
    const before = context()
    await advance()
    expect(read).toHaveBeenLastCalledWith(4)
    expect(context().seq).toBe(5)
    expect(context().tags).toBe(before.tags)
    expect(context().tagsByTarget).toBe(before.tagsByTarget)
  })

  it('replaces the data when a tag changed', async () => {
    const renamed: TagRef[] = [{ id: 'lp', path: 'ledger/entries' }]
    const read = vi
      .fn<(since: number | null) => Promise<TagIndexRead>>()
      .mockResolvedValueOnce({ seq: 4, tags, items })
      .mockResolvedValueOnce({ seq: 5, tags: renamed, items: [{ target_id: 'doc', id: 'lp', path: 'ledger/entries' }] })
    const { context } = start(read)
    await advance()
    await advance()
    expect(context().tags).toEqual(renamed)
    expect(context().tagsByTarget.doc).toEqual([{ id: 'lp', path: 'ledger/entries' }])
  })

  it('keeps each content\'s board count, and replaces it when a placement changes', async () => {
    const read = vi
      .fn<(since: number | null) => Promise<TagIndexRead>>()
      .mockResolvedValueOnce({ seq: 4, tags, items, counts: [{ content_id: 'doc', boards: 2 }] })
      .mockResolvedValueOnce({ seq: 5, tags, items, counts: [{ content_id: 'doc', boards: 3 }] })
    const { context } = start(read)
    await advance()
    expect(context().boardCounts).toEqual({ doc: 2 })
    await advance()
    expect(context().boardCounts).toEqual({ doc: 3 })
  })

  it('keeps the last good data and reports the failure', async () => {
    const read = vi
      .fn<(since: number | null) => Promise<TagIndexRead>>()
      .mockResolvedValueOnce({ seq: 4, tags, items })
      .mockRejectedValueOnce(new Error('core offline'))
    const { context } = start(read)
    await advance()
    await advance()
    expect(context()).toMatchObject({ tags, error: 'core offline' })
  })

  it('stops polling when the machine stops', async () => {
    const read = vi.fn(async () => null)
    const { actor } = start(read)
    await advance()
    actor.stop()
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledTimes(1)
  })
})

describe('groupByTarget', () => {
  it('groups tags by item, keeping the order given', () => {
    expect(
      groupByTarget([
        { target_id: 'a', id: '1', path: 'x' },
        { target_id: 'a', id: '2', path: 'y' },
        { target_id: 'b', id: '3', path: 'z' },
      ]),
    ).toEqual({
      a: [
        { id: '1', path: 'x' },
        { id: '2', path: 'y' },
      ],
      b: [{ id: '3', path: 'z' }],
    })
  })
})
