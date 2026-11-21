import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeCore } from '../transport'
import {
  boardsOf,
  isFiltered,
  kindCount,
  kindLabel,
  knowledge,
  loadKnowledge,
  NO_FILTERS,
  placeContent,
  tagCount,
  toQuery,
  unplacedCount,
  type KnowledgeItem,
} from './knowledgeCore'

vi.mock('../transport', () => ({ invokeCore: vi.fn() }))

const call = vi.mocked(invokeCore)

const board = (id: string, title = id) => ({ board_id: id, title, pinned: false, archived_at: null, node_count: 1, updated_at: 1 })

function item(id: string, extra: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return { content_id: id, kind: 'doc', title: id, updated_at: 1, archived_at: null, tags: [], placements: [], ...extra }
}

const tree = [{ id: 't1', name: 'billing', path: 'billing', count: 0, total: 0, children: [] }]

beforeEach(() => call.mockReset())

describe('toQuery', () => {
  it('sends only the filters that narrow, in the MCP tool\'s shape', () => {
    expect(toQuery(NO_FILTERS)).toEqual({})
    expect(toQuery({ ...NO_FILTERS, text: '  ' })).toEqual({})
    expect(
      toQuery({ text: 'ledger', tag: { id: 't1', path: 'billing' }, kind: 'postit', placement: { kind: 'board', boardId: 'b1' }, archived: true }),
    ).toEqual({ text: 'ledger', tag_ids: ['t1'], kind: 'postit', board_id: 'b1', archived: true })
    expect(toQuery({ ...NO_FILTERS, placement: { kind: 'unplaced' } })).toEqual({ unplaced: true })
  })

  it('knows when the list is narrowed', () => {
    expect(isFiltered(NO_FILTERS)).toBe(false)
    expect(isFiltered({ ...NO_FILTERS, text: 'x' })).toBe(true)
    expect(isFiltered({ ...NO_FILTERS, archived: true })).toBe(true)
    expect(isFiltered({ ...NO_FILTERS, placement: { kind: 'unplaced' } })).toBe(true)
  })
})

describe('loadKnowledge', () => {
  it('reads the filtered items, every active item, the tags and the boards', async () => {
    call.mockImplementation(async (command: string, args?: unknown) => {
      if (command === 'tags_tree') return tree
      if (command === 'list_boards') return [board('b1')]
      if (command === 'knowledge') {
        const { query } = args as { query: { text?: string } }
        return query.text ? [item('match')] : [item('match'), item('other')]
      }
      return undefined
    })
    const filters = { ...NO_FILTERS, text: 'mat', tag: { id: 't1', path: 'billing' }, placement: { kind: 'board' as const, boardId: 'b1' } }
    const { data, filters: used } = await loadKnowledge(filters)
    expect(data.items.map((i) => i.content_id)).toEqual(['match'])
    expect(data.all).toHaveLength(2)
    expect(data.boards).toHaveLength(1)
    expect(data.loadedAt).toBeGreaterThan(0)
    expect(used).toEqual(filters)
    expect(call).toHaveBeenCalledWith('knowledge', { query: { text: 'mat', tag_ids: ['t1'], board_id: 'b1' } })
  })

  it('drops a tag or board filter whose target is gone, instead of failing every reload', async () => {
    call.mockImplementation(async (command: string) => {
      if (command === 'tags_tree') return tree
      if (command === 'list_boards') return []
      return []
    })
    const { filters } = await loadKnowledge({ ...NO_FILTERS, tag: { id: 'gone', path: 'gone' }, placement: { kind: 'board', boardId: 'gone' } })
    expect(filters.tag).toBeNull()
    expect(filters.placement).toEqual({ kind: 'any' })
    expect(call).toHaveBeenCalledWith('knowledge', { query: {} })
  })

  it('places content on a board through the core command', async () => {
    call.mockResolvedValue({ board_id: 'b1', node_id: 'n1', content_id: 'd1' })
    expect((await placeContent('b1', 'd1')).node_id).toBe('n1')
    expect(call).toHaveBeenCalledWith('place_content', { boardId: 'b1', contentId: 'd1' })
  })

  it('calls the core command with the query wrapped', async () => {
    call.mockResolvedValue([])
    await knowledge({ kind: 'doc' })
    expect(call).toHaveBeenCalledWith('knowledge', { query: { kind: 'doc' } })
  })
})

describe('counts and labels', () => {
  const all = [
    item('a', { tags: [{ id: 't2', path: 'billing/sap' }, { id: 't1', path: 'billing' }] }),
    item('b', { kind: 'postit', tags: [{ id: 't3', path: 'billingual' }], placements: [{ board_id: 'b1', node_id: 'n1' }] }),
  ]

  it('counts each item once under a tag and its descendants', () => {
    expect(tagCount(all, 'billing')).toBe(1)
    expect(tagCount(all, 'billing/sap')).toBe(1)
    expect(tagCount(all, 'billingual')).toBe(1)
  })

  it('counts kinds and unplaced items', () => {
    expect(kindCount(all, 'doc')).toBe(1)
    expect(kindCount(all, 'postit')).toBe(1)
    expect(unplacedCount(all)).toBe(1)
    expect(kindLabel('doc')).toBe('Document')
    expect(kindLabel('postit')).toBe('Note')
  })

  it('lists the distinct known boards an item sits on', () => {
    const placed = item('x', {
      placements: [
        { board_id: 'b1', node_id: 'n1' },
        { board_id: 'b1', node_id: 'n2' },
        { board_id: 'b2', node_id: 'n3' },
        { board_id: 'unknown', node_id: 'n4' },
      ],
    })
    expect(boardsOf(placed, [board('b1', 'One'), board('b2', 'Two')]).map((b) => b.title)).toEqual(['One', 'Two'])
  })
})
