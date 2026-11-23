import { describe, expect, it } from 'vitest'
import { sceneConnections, sceneNodes, sceneShapes, sceneTexts, type TextCache } from './adapter'
import type { SceneRecord } from './types'

// The sample shop: Summer sale launch, with a checklist, a returns doc and a post-it.
const record = (id: string, type: string, fields: Record<string, unknown>): SceneRecord => ({ id, type, fields: { type, ...fields } })
const node = (id: string, fields: Record<string, unknown> = {}) =>
  record(id, 'node', { x: 0, y: 0, w: 290, h: 230, z: 'a0', kind: 'doc', content_id: `c-${id}`, mode: 'minimized', archived_at: null, ...fields })

describe('scene adapter', () => {
  it('derives nodes in drawing order, keeps a kind from a newer build, and skips archived and malformed ones', () => {
    const records = [
      node('launch', { z: 'a2' }),
      node('returns', { z: 'a1', kind: 'postit', mode: 'expanded' }),
      node('gone', { archived_at: 1700000000000 }),
      node('future', { z: 'a3', kind: 'sticker' }),
      node('broken', { x: 'left' }),
      node('badz', { z: '!' }),
      record('board', 'board', { title: 'Summer sale launch' }),
    ]
    expect(sceneNodes(records)).toEqual([
      { id: 'returns', kind: 'postit', contentId: 'c-returns', x: 0, y: 0, w: 290, h: 230, mode: 'expanded', z: 'a1' },
      { id: 'launch', kind: 'doc', contentId: 'c-launch', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a2' },
      // Drawn as a placeholder (components/registry.ts).
      { id: 'future', kind: 'sticker', contentId: 'c-future', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a3' },
    ])
  })

  it('orders nodes with the same z by id', () => {
    const nodes = sceneNodes([node('b'), node('a')])
    expect(nodes.map((n) => n.id)).toEqual(['a', 'b'])
  })

  it('keeps connectors whose bound ends are visible items, free ends too, with their v2 fields (#156)', () => {
    const records = [
      node('launch'),
      node('returns', { z: 'a1' }),
      node('hidden', { archived_at: 1 }),
      record('c1', 'connector', { from: { id: 'launch' }, to: { id: 'returns' }, label: 'feeds' }),
      record('c2', 'connector', { from: { id: 'launch' }, to: { x: 10, y: 10 } }),
      record('c3', 'connector', { from: { id: 'launch' }, to: { id: 'hidden' } }),
      record('c4', 'connector', { from: { id: 'launch' }, to: { id: 'launch' } }),
      record('c5', 'connector', { from: { id: 'launch' }, to: { id: 'returns' }, archived_at: 1 }),
      record('c6', 'connector', { from: { id: 'launch', anchor: 'right' }, to: { id: 'returns', anchor: { x: 0, y: 0.5 } }, routing: 'elbow', arrows: { to: 'triangle', from: 'star' }, bend: 8, label_at: 0.2, style: { stroke: 'blue', stroke_width: 4, dash: 'dashed', opacity: 0.5 } }),
      record('c7', 'connector', { from: { id: 'launch', anchor: 'north' }, to: { y: 1 }, routing: 'zigzag' }),
    ]
    const nodes = sceneNodes(records)
    const connections = sceneConnections(records, nodes)
    expect(connections.map((c) => c.id)).toEqual(['c1', 'c2', 'c6'])
    expect(connections[0]).toMatchObject({ from: 'launch', to: 'returns', label: 'feeds', labelAt: 0.5, routing: 'straight', arrows: { from: 'none', to: 'none' }, bend: 0, style: { stroke: null } })
    expect(connections[1]).toMatchObject({ to: null, ends: { to: { x: 10, y: 10 } } })
    expect(connections[2]).toMatchObject({
      ends: { from: { id: 'launch', anchor: 'right' }, to: { id: 'returns', anchor: { x: 0, y: 0.5 } } }, routing: 'elbow',
      arrows: { from: 'none', to: 'triangle' }, bend: 8, labelAt: 0.2, style: { stroke: 'blue', strokeWidth: 4, dash: 'dashed', opacity: 0.5 },
    })
  })

  it('derives text items with their blocks, size, alignment and wrap, skipping archived and sizeless ones (#157)', () => {
    const text = (id: string, fields: Record<string, unknown> = {}) =>
      record(id, 'text', { x: 0, y: 0, w: 100, h: 23, z: 'a0', blocks: [{ type: 'paragraph', runs: [{ text: id }] }], ...fields })
    const cache: TextCache = new WeakMap()
    const records = [text('b', { z: 'a1', size: 32, align: 'center', wrap: true }), text('a'), text('gone', { archived_at: 1 }), text('flat', { h: 0 })]
    const texts = sceneTexts(records, cache)
    expect(texts.map((item) => item.id)).toEqual(['a', 'b'])
    expect(texts[1]).toMatchObject({ kind: 'text', size: 32, align: 'center', wrap: true, blocks: [{ type: 'paragraph', runs: [{ text: 'b' }] }] })
    expect(texts[0]).toMatchObject({ size: 16, align: 'left', wrap: false })
    expect(sceneTexts(records, cache)[0]).toBe(texts[0])
  })

  it('derives shapes in drawing order with their type, text and resolved style, skipping archived and sizeless ones (#155)', () => {
    const shape = (id: string, fields: Record<string, unknown> = {}) =>
      record(id, 'shape', { x: 10, y: 20, w: 160, h: 100, z: 'a0', shape: 'diamond', text: 'Paid?', ...fields })
    const records = [
      shape('top', { z: 'a2', style: { fill: 'blue', stroke_width: 4 } }),
      shape('plain', { z: 'a1', shape: undefined, text: undefined }),
      shape('gone', { archived_at: 5 }),
      shape('flat', { h: 0 }),
      shape('sticky', { z: 'a3', shape: 'sticky' }),
      node('card'),
    ]
    const shapes = sceneShapes(records)
    expect(shapes.map((item) => item.id)).toEqual(['plain', 'top', 'sticky'])
    expect(shapes[0]).toMatchObject({ kind: 'shape', contentId: '', shape: 'rectangle', text: '', mode: 'minimized' })
    expect(shapes[1]).toMatchObject({ shape: 'diamond', text: 'Paid?', style: { fill: 'blue', stroke: 'neutral', strokeWidth: 4 } })
    expect(shapes[2].style).toMatchObject({ fill: 'yellow' })
    const cache = new WeakMap()
    expect(sceneShapes(records, cache)[1]).toBe(sceneShapes(records, cache)[1])
  })
})
