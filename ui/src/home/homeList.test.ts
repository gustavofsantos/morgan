import { describe, expect, it } from 'vitest'
import type { BoardInfo } from '../board/core'
import type { TagNode, TagRef } from '../tags/core'
import { boardsFor, editedAgo, flattenTags, homeOrder, tagCount, type BoardTags, type HomeData } from './homeList'

const NOW = 10_000_000_000

function board(id: string, extra: Partial<BoardInfo> = {}): BoardInfo {
  return { board_id: id, title: id, pinned: false, archived_at: null, node_count: 0, updated_at: NOW, ...extra }
}

const ref = (id: string, path: string): TagRef => ({ id, path })

function node(id: string, path: string, children: TagNode[] = []): TagNode {
  return { id, name: path.split('/').at(-1) ?? path, path, count: 0, total: 0, children }
}

function data(boards: BoardInfo[], tagged: Record<string, TagRef[]> = {}, untagged: string[] = []): HomeData {
  const tagsByBoard: BoardTags = new Map(Object.entries(tagged))
  return { boards, tags: [], tagsByBoard, untagged: new Set(untagged), loadedAt: NOW }
}

describe('homeOrder', () => {
  it('lists pinned boards first, then the most recently changed', () => {
    const ordered = homeOrder([
      board('old', { updated_at: 1 }),
      board('new', { updated_at: 9 }),
      board('pin-old', { pinned: true, updated_at: 2 }),
      board('pin-new', { pinned: true, updated_at: 8 }),
    ])
    expect(ordered.map((item) => item.board_id)).toEqual(['pin-new', 'pin-old', 'new', 'old'])
  })
})

describe('boardsFor', () => {
  const boards = [
    board('a'),
    board('pinned', { pinned: true }),
    board('archived', { archived_at: 5 }),
    board('tagged-deep'),
    board('tagged-parent'),
    board('loose'),
  ]
  const tagged = {
    'tagged-deep': [ref('t2', 'billing/sap/ledger')],
    'tagged-parent': [ref('t1', 'billing')],
    archived: [ref('t1', 'billing')],
  }
  const d = data(boards, tagged, ['a', 'pinned', 'loose'])

  it('all whiteboards leaves out archived boards', () => {
    expect(boardsFor(d, { kind: 'all' }).map((item) => item.board_id)).not.toContain('archived')
  })

  it('pinned keeps active pinned boards only', () => {
    expect(boardsFor(d, { kind: 'pinned' }).map((item) => item.board_id)).toEqual(['pinned'])
  })

  it('untagged uses the core list of untagged boards', () => {
    expect(boardsFor(d, { kind: 'untagged' }).map((item) => item.board_id).toSorted()).toEqual(['a', 'loose', 'pinned'])
  })

  it('archived lists archived boards only', () => {
    expect(boardsFor(d, { kind: 'archived' }).map((item) => item.board_id)).toEqual(['archived'])
  })

  it('a parent tag includes boards tagged with a tag below it, and not siblings that share a prefix', () => {
    const billing = boardsFor(d, { kind: 'tag', tagId: 't1', path: 'billing' }).map((item) => item.board_id)
    expect(billing.toSorted()).toEqual(['tagged-deep', 'tagged-parent'])
    expect(boardsFor(d, { kind: 'tag', tagId: 'x', path: 'bill' })).toEqual([])
  })

  it('a tag filter leaves out archived boards', () => {
    expect(boardsFor(d, { kind: 'tag', tagId: 't1', path: 'billing' }).map((item) => item.board_id)).not.toContain('archived')
  })
})

describe('tagCount', () => {
  it('counts active boards under the path, once each', () => {
    const d = data(
      [board('one'), board('two'), board('gone', { archived_at: 1 })],
      { one: [ref('a', 'billing'), ref('b', 'billing/sap')], two: [ref('b', 'billing/sap')], gone: [ref('a', 'billing')] },
    )
    expect(tagCount(d, 'billing')).toBe(2)
    expect(tagCount(d, 'billing/sap')).toBe(2)
    expect(tagCount(d, 'research')).toBe(0)
  })
})

describe('flattenTags', () => {
  const tree = [node('1', 'billing', [node('2', 'billing/sap', [node('3', 'billing/sap/ledger')])]), node('4', 'research')]

  it('shows every tag, indented, when nothing is collapsed', () => {
    const rows = flattenTags(tree, new Set())
    expect(rows.map((row) => [row.node.path, row.depth])).toEqual([
      ['billing', 0],
      ['billing/sap', 1],
      ['billing/sap/ledger', 2],
      ['research', 0],
    ])
  })

  it('hides the children of a collapsed tag', () => {
    const rows = flattenTags(tree, new Set(['1']))
    expect(rows.map((row) => row.node.path)).toEqual(['billing', 'research'])
    expect(rows[0]?.expanded).toBe(false)
  })
})

describe('editedAgo', () => {
  const ago = (ms: number) => editedAgo(NOW - ms, NOW)
  it('phrases the age in the artboard\'s words', () => {
    expect(ago(30_000)).toBe('edited just now')
    expect(ago(4 * 60_000)).toBe('edited 4 min ago')
    expect(ago(60 * 60_000)).toBe('edited 1 h ago')
    expect(ago(25 * 60 * 60_000)).toBe('edited yesterday')
    expect(ago(3 * 24 * 60 * 60_000)).toBe('edited 3 days ago')
    expect(ago(8 * 24 * 60 * 60_000)).toBe('edited last week')
    expect(ago(30 * 24 * 60 * 60_000)).toBe('edited 4 weeks ago')
  })
})
