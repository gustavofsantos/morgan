import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor, fromCallback, fromPromise } from 'xstate'
import { EMPTY_KNOWLEDGE, NO_FILTERS, type KnowledgeData, type KnowledgeFilters } from './knowledgeCore'
import { knowledgeMachine, SEARCH_DEBOUNCE_MS } from './knowledgeMachine'

const data = (title: string): KnowledgeData => ({
  ...EMPTY_KNOWLEDGE,
  items: [{ content_id: title, kind: 'doc', title, updated_at: 1, archived_at: null, tags: [], placements: [] }],
  loadedAt: 1,
})

type Load = (filters: KnowledgeFilters) => Promise<{ data: KnowledgeData; filters: KnowledgeFilters }>

type Place = (request: { contentId: string; boardId: string; boardTitle: string }) => Promise<void>

function start(overrides: { load?: Load; place?: Place; watch?: (changed: () => void) => () => void } = {}) {
  const place = vi.fn<Place>(overrides.place ?? (async () => undefined))
  const load = vi.fn<Load>(overrides.load ?? (async (filters) => ({ data: data(filters.text || 'all'), filters })))
  const actor = createActor(
    knowledgeMachine.provide({
      actors: {
        load: fromPromise(async ({ input }) => load(input)),
        place: fromPromise(async ({ input }) => place(input)),
        watch: fromCallback(({ sendBack }) => (overrides.watch ?? (() => () => undefined))(() => sendBack({ type: 'CHANGED' }))),
      },
    }),
  ).start()
  return { actor, load, place }
}

const ready = (actor: ReturnType<typeof start>['actor']) =>
  vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))

afterEach(() => vi.useRealTimers())

describe('knowledge machine', () => {
  it('loads everything at first', async () => {
    const { actor, load } = start()
    await ready(actor)
    expect(load).toHaveBeenCalledWith(NO_FILTERS)
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('all')
  })

  it('waits for typing to pause, then runs only the latest search', async () => {
    vi.useFakeTimers()
    const { actor, load } = start()
    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    load.mockClear()

    actor.send({ type: 'TEXT', text: 'le' })
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 10)
    actor.send({ type: 'TEXT', text: 'ledger' })
    expect(actor.getSnapshot().matches('debouncing')).toBe(true)
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 10)
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20)

    await vi.waitFor(() => expect(actor.getSnapshot().matches('ready')).toBe(true))
    expect(load).toHaveBeenCalledTimes(1)
    expect(load.mock.calls[0]?.[0].text).toBe('ledger')
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('ledger')
  })

  it('never lets an older search land over a newer one', async () => {
    const pending: (() => void)[] = []
    const { actor } = start({
      load: (filters) =>
        new Promise((resolve) => {
          pending.push(() => resolve({ data: data(filters.text || 'stale'), filters }))
        }),
    })
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    pending[0]?.()
    await ready(actor)

    actor.send({ type: 'FILTER', filters: { kind: 'doc' } })
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    actor.send({ type: 'TEXT', text: 'new' })
    await vi.waitFor(() => expect(pending).toHaveLength(3), { timeout: 1000 })
    pending[2]?.()
    await ready(actor)
    pending[1]?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('new')
    expect(actor.getSnapshot().context.filters.kind).toBe('doc')
  })

  it('combines filters, and Everything clears them but keeps the text', async () => {
    const { actor, load } = start()
    await ready(actor)
    actor.send({ type: 'FILTER', filters: { kind: 'postit' } })
    actor.send({ type: 'FILTER', filters: { tag: { id: 't1', path: 'billing' }, archived: true } })
    await ready(actor)
    expect(actor.getSnapshot().context.filters).toEqual({ ...NO_FILTERS, kind: 'postit', tag: { id: 't1', path: 'billing' }, archived: true })
    expect(load).toHaveBeenLastCalledWith(actor.getSnapshot().context.filters)

    actor.send({ type: 'TEXT', text: 'plan' })
    actor.send({ type: 'EVERYTHING' })
    await ready(actor)
    expect(actor.getSnapshot().context.filters).toEqual({ ...NO_FILTERS, text: 'plan' })
  })

  it('takes the filters the load used, so a vanished tag stops filtering', async () => {
    const { actor } = start({ load: async (filters) => ({ data: data('x'), filters: { ...filters, tag: null } }) })
    await ready(actor)
    actor.send({ type: 'FILTER', filters: { tag: { id: 'gone', path: 'gone' } } })
    await ready(actor)
    expect(actor.getSnapshot().context.filters.tag).toBeNull()
  })

  it('reloads when the store changes, and once more if it changed during a load', async () => {
    let changed: () => void = () => undefined
    let release: () => void = () => undefined
    let calls = 0
    const { actor } = start({
      watch: (notify) => {
        changed = notify
        return () => undefined
      },
      load: (filters) => {
        calls += 1
        if (calls === 2) return new Promise((resolve) => (release = () => resolve({ data: data('second'), filters })))
        return Promise.resolve({ data: data(`load ${calls}`), filters })
      },
    })
    await ready(actor)
    changed()
    await vi.waitFor(() => expect(calls).toBe(2))
    changed()
    release()
    await vi.waitFor(() => expect(calls).toBe(3))
    await ready(actor)
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('load 3')
  })

  it('shows a failed load and retries it', async () => {
    let fail = true
    const { actor } = start({
      load: async (filters) => {
        if (fail) throw new Error('store locked')
        return { data: data('back'), filters }
      },
    })
    await ready(actor)
    expect(actor.getSnapshot().context.error).toContain('store locked')
    fail = false
    actor.send({ type: 'RETRY' })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toBe(''))
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('back')
  })

  it('selects an item and collapses tag rows', async () => {
    const { actor } = start()
    await ready(actor)
    actor.send({ type: 'SELECT', contentId: 'all' })
    expect(actor.getSnapshot().context.selectedId).toBe('all')
    actor.send({ type: 'TOGGLE_TAG', tagId: 't1' })
    expect(actor.getSnapshot().context.collapsed).toEqual(['t1'])
    actor.send({ type: 'TOGGLE_TAG', tagId: 't1' })
    expect(actor.getSnapshot().context.collapsed).toEqual([])
    actor.send({ type: 'SELECT', contentId: null })
    expect(actor.getSnapshot().context.selectedId).toBeNull()
  })

  it('places an item on a board, says so, and loads again', async () => {
    const { actor, load, place } = start()
    await ready(actor)
    load.mockClear()
    actor.send({ type: 'PLACE', contentId: 'd1', boardId: 'b2', boardTitle: 'Roadmap' })
    expect(actor.getSnapshot().matches('placing')).toBe(true)
    await ready(actor)
    expect(place).toHaveBeenCalledWith({ contentId: 'd1', boardId: 'b2', boardTitle: 'Roadmap' })
    expect(load).toHaveBeenCalledTimes(1)
    expect(actor.getSnapshot().context.notice).toBe('Placed on Roadmap')
    expect(actor.getSnapshot().context.placing).toBeNull()
  })

  it('reports a placement that failed and keeps the list', async () => {
    const { actor } = start({ place: async () => { throw new Error('board is archived') } })
    await ready(actor)
    actor.send({ type: 'PLACE', contentId: 'd1', boardId: 'b2', boardTitle: 'Roadmap' })
    await vi.waitFor(() => expect(actor.getSnapshot().context.error).toContain('board is archived'))
    expect(actor.getSnapshot().context.notice).toBe('')
    expect(actor.getSnapshot().context.data.items[0]?.title).toBe('all')
  })
})
