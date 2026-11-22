import { describe, expect, it } from 'vitest'
import type { TagNode, TagRef } from './core'
import { flattenTree, normalizePath, tagOptions } from './tagOptions'

const tags: TagRef[] = [
  { id: 'l', path: 'orders' },
  { id: 'lp', path: 'orders/returns' },
  { id: 'b', path: 'catalog' },
  { id: 'bs', path: 'catalog/sku' },
  { id: 'pe', path: 'people' },
]

const paths = (options: ReturnType<typeof tagOptions>) =>
  options.map((option) => (option.kind === 'tag' ? option.tag.path : `create:${option.path}`))

describe('normalizePath', () => {
  it('trims segments and drops empty ones', () => {
    expect(normalizePath(' Orders / returns/ ')).toBe('Orders/returns')
    expect(normalizePath('//')).toBe('')
  })
})

describe('flattenTree', () => {
  it('lists parents before children with full paths', () => {
    const tree: TagNode[] = [
      {
        id: 'l',
        name: 'orders',
        path: 'orders',
        count: 0,
        total: 1,
        children: [{ id: 'lp', name: 'returns', path: 'orders/returns', count: 1, total: 1, children: [] }],
      },
    ]
    expect(flattenTree(tree)).toEqual([
      { id: 'l', path: 'orders' },
      { id: 'lp', path: 'orders/returns' },
    ])
  })
})

describe('tagOptions', () => {
  it('lists unapplied tags for an empty query, with no create row', () => {
    expect(paths(tagOptions('', tags, ['b']))).toEqual(['catalog/sku', 'orders', 'orders/returns', 'people'])
  })

  it('matches any part of a nested path', () => {
    expect(paths(tagOptions('ret', tags, []))).toEqual(['orders/returns', 'create:ret'])
    expect(paths(tagOptions('sku', tags, []))).toEqual(['catalog/sku', 'create:sku'])
  })

  it('puts the exact path first, then prefixes, then other matches', () => {
    expect(paths(tagOptions('orders', tags, []))).toEqual(['orders', 'orders/returns'])
    expect(paths(tagOptions('catalog', tags, []))).toEqual(['catalog', 'catalog/sku'])
  })

  it('matches case-insensitively and ignores spaces around segments', () => {
    expect(paths(tagOptions(' ORDERS / Ret ', tags, []))).toEqual(['orders/returns', 'create:ORDERS/Ret'])
  })

  it('offers a create row only when no tag has exactly that path', () => {
    expect(paths(tagOptions('orders/carts', tags, []))).toEqual(['create:orders/carts'])
    expect(paths(tagOptions('orders/ret', tags, []))).toEqual(['orders/returns', 'create:orders/ret'])
    expect(paths(tagOptions('Orders', tags, []))).not.toContain('create:Orders')
  })

  it('leaves out tags already applied, and offers no create row for an applied exact match', () => {
    expect(paths(tagOptions('orders', tags, ['l']))).toEqual(['orders/returns'])
    expect(paths(tagOptions('orders', tags, ['l', 'lp']))).toEqual([])
  })

  it('shows at most eight rows', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, path: `x/t${index}` }))
    expect(tagOptions('x', many, [])).toHaveLength(8)
  })
})
