import { beforeEach, describe, expect, it, vi } from 'vitest'

const invokeCore = vi.fn()
vi.mock('../transport', () => ({ invokeCore: (...args: unknown[]) => invokeCore(...args) }))

import { createTagPath } from './createTagPath'

describe('createTagPath', () => {
  beforeEach(() => invokeCore.mockReset())

  it('reuses existing segments and creates only the missing ones, under their parents', async () => {
    invokeCore.mockImplementation(async (command: string) => {
      if (command === 'tags_tree') {
        return [{ id: 'l', name: 'ledger', path: 'ledger', count: 0, total: 0, children: [] }]
      }
      if (command === 'create_tag') return 'new-posting'
      return undefined
    })

    await expect(createTagPath(' Ledger / posting ')).resolves.toEqual({
      id: 'new-posting',
      path: 'Ledger/posting',
    })
    expect(invokeCore).toHaveBeenCalledWith('create_tag', { parentId: 'l', name: 'posting' })
    expect(invokeCore.mock.calls.filter(([command]) => command === 'create_tag')).toHaveLength(1)
  })

  it('creates every segment of a path that is entirely new', async () => {
    invokeCore.mockImplementation(async (command: string, args?: { parentId: string | null; name: string }) => {
      if (command === 'tags_tree') return []
      if (command === 'create_tag') return `id-${args?.name}`
      return undefined
    })

    await expect(createTagPath('ledger/posting')).resolves.toEqual({ id: 'id-posting', path: 'ledger/posting' })
    expect(invokeCore).toHaveBeenCalledWith('create_tag', { parentId: null, name: 'ledger' })
    expect(invokeCore).toHaveBeenCalledWith('create_tag', { parentId: 'id-ledger', name: 'posting' })
  })

  it('refuses an empty path without touching the core', async () => {
    await expect(createTagPath(' / ')).rejects.toThrow('A tag needs a name')
    expect(invokeCore).not.toHaveBeenCalled()
  })
})
