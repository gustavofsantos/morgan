import { beforeEach, describe, expect, it, vi } from 'vitest'

const invokeCore = vi.fn()
vi.mock('../transport', () => ({ invokeCore: (...args: unknown[]) => invokeCore(...args) }))

import * as tags from './core'

describe('tags core wrappers', () => {
  beforeEach(() => invokeCore.mockReset().mockResolvedValue(undefined))

  it('sends each command with its camelCase arguments', async () => {
    await tags.createTag(null, 'catalog')
    expect(invokeCore).toHaveBeenLastCalledWith('create_tag', { parentId: null, name: 'catalog' })

    await tags.moveTag('t1', 'p1')
    expect(invokeCore).toHaveBeenLastCalledWith('move_tag', { tagId: 't1', parentId: 'p1' })

    await tags.mergeTag('a', 'b')
    expect(invokeCore).toHaveBeenLastCalledWith('merge_tag', { fromId: 'a', intoId: 'b' })

    await tags.applyTag('doc', 't1')
    expect(invokeCore).toHaveBeenLastCalledWith('apply_tag', { targetId: 'doc', tagId: 't1' })

    await tags.removeTag('doc', 't1')
    expect(invokeCore).toHaveBeenLastCalledWith('remove_tag', { targetId: 'doc', tagId: 't1' })

    await tags.tagItems('t1')
    expect(invokeCore).toHaveBeenLastCalledWith('tag_items', { tagId: 't1' })

    await tags.tagsOf('doc')
    expect(invokeCore).toHaveBeenLastCalledWith('tags_of', { targetId: 'doc' })

    await tags.untaggedItems()
    expect(invokeCore).toHaveBeenLastCalledWith('untagged_items')
  })

  it('returns what the core returns', async () => {
    const tree = [{ id: 't1', name: 'catalog', path: 'catalog', count: 0, total: 2, children: [] }]
    invokeCore.mockResolvedValueOnce(tree)
    await expect(tags.tagsTree()).resolves.toEqual(tree)
    expect(invokeCore).toHaveBeenLastCalledWith('tags_tree')
  })
})
