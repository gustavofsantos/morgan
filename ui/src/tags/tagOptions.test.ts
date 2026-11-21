import { describe, expect, it } from 'vitest'
import type { TagNode, TagRef } from './core'
import { flattenTree, normalizePath, tagOptions } from './tagOptions'

const tags: TagRef[] = [
  { id: 'l', path: 'ledger' },
  { id: 'lp', path: 'ledger/posting' },
  { id: 'b', path: 'billing' },
  { id: 'bs', path: 'billing/sap' },
  { id: 'pe', path: 'people' },
]

const paths = (options: ReturnType<typeof tagOptions>) =>
  options.map((option) => (option.kind === 'tag' ? option.tag.path : `create:${option.path}`))

describe('normalizePath', () => {
  it('trims segments and drops empty ones', () => {
    expect(normalizePath(' Ledger / posting/ ')).toBe('Ledger/posting')
    expect(normalizePath('//')).toBe('')
  })
})

describe('flattenTree', () => {
  it('lists parents before children with full paths', () => {
    const tree: TagNode[] = [
      {
        id: 'l',
        name: 'ledger',
        path: 'ledger',
        count: 0,
        total: 1,
        children: [{ id: 'lp', name: 'posting', path: 'ledger/posting', count: 1, total: 1, children: [] }],
      },
    ]
    expect(flattenTree(tree)).toEqual([
      { id: 'l', path: 'ledger' },
      { id: 'lp', path: 'ledger/posting' },
    ])
  })
})

describe('tagOptions', () => {
  it('lists unapplied tags for an empty query, with no create row', () => {
    expect(paths(tagOptions('', tags, ['b']))).toEqual(['billing/sap', 'ledger', 'ledger/posting', 'people'])
  })

  it('matches any part of a nested path', () => {
    expect(paths(tagOptions('post', tags, []))).toEqual(['ledger/posting', 'create:post'])
    expect(paths(tagOptions('sap', tags, []))).toEqual(['billing/sap', 'create:sap'])
  })

  it('puts the exact path first, then prefixes, then other matches', () => {
    expect(paths(tagOptions('ledger', tags, []))).toEqual(['ledger', 'ledger/posting'])
    expect(paths(tagOptions('billing', tags, []))).toEqual(['billing', 'billing/sap'])
  })

  it('matches case-insensitively and ignores spaces around segments', () => {
    expect(paths(tagOptions(' LEDGER / Post ', tags, []))).toEqual(['ledger/posting', 'create:LEDGER/Post'])
  })

  it('offers a create row only when no tag has exactly that path', () => {
    expect(paths(tagOptions('ledger/costs', tags, []))).toEqual(['create:ledger/costs'])
    expect(paths(tagOptions('ledger/post', tags, []))).toEqual(['ledger/posting', 'create:ledger/post'])
    expect(paths(tagOptions('Ledger', tags, []))).not.toContain('create:Ledger')
  })

  it('leaves out tags already applied, and offers no create row for an applied exact match', () => {
    expect(paths(tagOptions('ledger', tags, ['l']))).toEqual(['ledger/posting'])
    expect(paths(tagOptions('ledger', tags, ['l', 'lp']))).toEqual([])
  })

  it('shows at most eight rows', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, path: `x/t${index}` }))
    expect(tagOptions('x', many, [])).toHaveLength(8)
  })
})
