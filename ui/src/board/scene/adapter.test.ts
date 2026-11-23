import { describe, expect, it } from 'vitest'
import { sceneConnections, sceneNodes, sceneShapes } from './adapter'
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

  it('keeps connectors whose two ends are visible nodes, with their labels', () => {
    const records = [
      node('launch'),
      node('returns', { z: 'a1' }),
      node('hidden', { archived_at: 1 }),
      record('c1', 'connector', { from: { id: 'launch' }, to: { id: 'returns' }, label: 'feeds' }),
      record('c2', 'connector', { from: { id: 'launch' }, to: { x: 10, y: 10 } }),
      record('c3', 'connector', { from: { id: 'launch' }, to: { id: 'hidden' } }),
      record('c4', 'connector', { from: { id: 'launch' }, to: { id: 'launch' } }),
      record('c5', 'connector', { from: { id: 'launch' }, to: { id: 'returns' }, archived_at: 1 }),
    ]
    const nodes = sceneNodes(records)
    expect(sceneConnections(records, nodes)).toEqual([{ id: 'c1', from: 'launch', to: 'returns', label: 'feeds' }])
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
