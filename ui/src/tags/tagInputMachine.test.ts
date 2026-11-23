import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { TagRef } from './core'
import { tagInputMachine } from './tagInputMachine'
import type { TagOption } from './tagOptions'

const existing: TagOption = { kind: 'tag', tag: { id: 'lp', path: 'orders/returns' } }
const create: TagOption = { kind: 'create', path: 'orders/carts' }

/** A machine with fake create. The deferred promise lets a test settle the create by hand. */
function start(createPath = vi.fn<(path: string) => Promise<TagRef>>()) {
  const actor = createActor(tagInputMachine, { input: { createPath } })
  actor.start()
  return { actor, createPath, context: () => actor.getSnapshot().context }
}

describe('tag input machine', () => {
  it('keeps the typed query and resets the highlight on each change', () => {
    const { actor, context } = start()
    actor.send({ type: 'MOVE', step: 1, count: 3 })
    expect(context().highlighted).toBe(1)
    actor.send({ type: 'INPUT', value: 'ret' })
    expect(context()).toMatchObject({ query: 'ret', highlighted: 0 })
  })

  it('wraps the highlight around the rows in both directions', () => {
    const { actor, context } = start()
    actor.send({ type: 'MOVE', step: -1, count: 3 })
    expect(context().highlighted).toBe(2)
    actor.send({ type: 'MOVE', step: 1, count: 3 })
    expect(context().highlighted).toBe(0)
    actor.send({ type: 'MOVE', step: 1, count: 0 })
    expect(context().highlighted).toBe(0)
  })

  it('chooses an existing tag, reports it, and clears the query', () => {
    const { actor, context } = start()
    const onChoose = vi.fn()
    actor.send({ type: 'INPUT', value: 'ret' })
    actor.send({ type: 'CONFIRM', option: existing, onChoose })
    expect(onChoose).toHaveBeenCalledWith({ id: 'lp', path: 'orders/returns' })
    expect(context()).toMatchObject({ query: '', highlighted: 0 })
    expect(actor.getSnapshot().value).toBe('editing')
  })

  it('does nothing when there is no row to choose', () => {
    const { actor, context } = start()
    const onChoose = vi.fn()
    actor.send({ type: 'INPUT', value: 'zzz' })
    actor.send({ type: 'CONFIRM', option: undefined, onChoose })
    expect(onChoose).not.toHaveBeenCalled()
    expect(context().query).toBe('zzz')
  })

  it('creates a new path only on an explicit create row, then reports the created tag', async () => {
    const createPath = vi.fn(async (path: string) => ({ id: 'new', path }))
    const { actor, context } = start(createPath)
    const onChoose = vi.fn()
    actor.send({ type: 'INPUT', value: 'orders/carts' })
    actor.send({ type: 'CONFIRM', option: create, onChoose })

    expect(actor.getSnapshot().value).toBe('creating')
    expect(context().creating).toBe('orders/carts')
    expect(createPath).toHaveBeenCalledWith('orders/carts')

    await vi.waitFor(() => expect(onChoose).toHaveBeenCalledWith({ id: 'new', path: 'orders/carts' }))
    expect(actor.getSnapshot().value).toBe('editing')
    expect(context()).toMatchObject({ query: '', creating: null, error: null })
  })

  it('ignores input while a create is running', async () => {
    let finish: (tag: TagRef) => void = () => undefined
    const createPath = vi.fn(() => new Promise<TagRef>((resolve) => (finish = resolve)))
    const { actor, context } = start(createPath)
    actor.send({ type: 'INPUT', value: 'orders/carts' })
    actor.send({ type: 'CONFIRM', option: create, onChoose: vi.fn() })
    actor.send({ type: 'INPUT', value: 'other' })
    expect(context().query).toBe('orders/carts')
    finish({ id: 'new', path: 'orders/carts' })
    await vi.waitFor(() => expect(actor.getSnapshot().value).toBe('editing'))
  })

  it('keeps the query and shows the error when the create fails', async () => {
    const createPath = vi.fn(async () => {
      throw new Error('tag name is taken')
    })
    const { actor, context } = start(createPath)
    const onChoose = vi.fn()
    actor.send({ type: 'INPUT', value: 'orders/carts' })
    actor.send({ type: 'CONFIRM', option: create, onChoose })
    await vi.waitFor(() => expect(context().error).toBe('tag name is taken'))
    expect(actor.getSnapshot().value).toBe('editing')
    expect(context()).toMatchObject({ query: 'orders/carts', creating: null })
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('reports a non-Error failure as text', async () => {
    const createPath = vi.fn(async () => {
      throw 'offline'
    })
    const { actor, context } = start(createPath)
    actor.send({ type: 'INPUT', value: 'x' })
    actor.send({ type: 'CONFIRM', option: { kind: 'create', path: 'x' }, onChoose: vi.fn() })
    await vi.waitFor(() => expect(context().error).toBe('offline'))
  })

  it('cancels by clearing the query, and clears a shown error on the next change', async () => {
    const createPath = vi.fn(async () => {
      throw new Error('nope')
    })
    const { actor, context } = start(createPath)
    actor.send({ type: 'INPUT', value: 'x' })
    actor.send({ type: 'CONFIRM', option: { kind: 'create', path: 'x' }, onChoose: vi.fn() })
    await vi.waitFor(() => expect(context().error).toBe('nope'))
    actor.send({ type: 'INPUT', value: 'xy' })
    expect(context().error).toBeNull()
    actor.send({ type: 'CANCEL' })
    expect(context()).toMatchObject({ query: '', highlighted: 0 })
  })
})
