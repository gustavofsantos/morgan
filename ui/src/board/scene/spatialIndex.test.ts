import { describe, expect, it } from 'vitest'
import { generateBoard } from '../../perf/generateBoard'
import { distanceToRect, intersects, rotatedBounds, type Rect } from './geometry'
import { createSpatialIndex } from './spatialIndex'

// Deterministic pseudo-random numbers so the fixture and timings are the same on every run.
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32
    return state / 2 ** 32
  }
}

function fixture(count: number, world: number, random: () => number): Map<string, Rect> {
  const items = new Map<string, Rect>()
  for (let i = 0; i < count; i++) {
    items.set(`item-${i}`, { x: random() * world, y: random() * world, w: 100 + random() * 300, h: 100 + random() * 300 })
  }
  return items
}

const bruteRect = (items: Map<string, Rect>, rect: Rect) => [...items].filter(([, bounds]) => intersects(bounds, rect)).map(([id]) => id).toSorted()

describe('spatial index', () => {
  it('finds exactly what a brute-force scan finds', () => {
    const random = seeded(7)
    const items = fixture(500, 10_000, random)
    const index = createSpatialIndex()
    for (const [id, rect] of items) index.insert(id, rect)
    for (let i = 0; i < 200; i++) {
      const rect = { x: random() * 10_000, y: random() * 10_000, w: random() * 2000, h: random() * 2000 }
      expect(index.queryRect(rect).toSorted()).toEqual(bruteRect(items, rect))
    }
  })

  it('handles negative coordinates and items spanning several cells', () => {
    const index = createSpatialIndex(100)
    index.insert('wide', { x: -450, y: -10, w: 900, h: 20 })
    expect(index.queryRect({ x: 300, y: 0, w: 1, h: 1 })).toEqual(['wide'])
    expect(index.queryRect({ x: -455, y: -5, w: 10, h: 1 })).toEqual(['wide'])
    expect(index.queryRect({ x: 500, y: 500, w: 10, h: 10 })).toEqual([])
  })

  it('moves an item on update and removes it', () => {
    const index = createSpatialIndex()
    index.insert('a', { x: 0, y: 0, w: 10, h: 10 })
    index.update('a', { x: 1000, y: 1000, w: 10, h: 10 })
    expect(index.queryPoint(5, 5)).toEqual([])
    expect(index.queryPoint(1005, 1005)).toEqual(['a'])
    expect(index.size).toBe(1)
    index.remove('a')
    index.remove('a')
    expect(index.queryPoint(1005, 1005)).toEqual([])
    expect(index.size).toBe(0)
  })

  it('reports each item once even when it spans many cells of the query', () => {
    const index = createSpatialIndex(50)
    index.insert('big', { x: 0, y: 0, w: 500, h: 500 })
    expect(index.queryRect({ x: 0, y: 0, w: 500, h: 500 })).toEqual(['big'])
  })

  it('hit-tests a point with tolerance, by distance to the box', () => {
    const index = createSpatialIndex()
    index.insert('box', { x: 100, y: 100, w: 50, h: 50 })
    expect(index.queryPoint(120, 120)).toEqual(['box'])
    expect(index.queryPoint(90, 120)).toEqual([])
    expect(index.queryPoint(90, 120, 10)).toEqual(['box'])
    expect(index.queryPoint(90, 90, 10)).toEqual([])
    expect(index.queryPoint(90, 90, 15)).toEqual(['box'])
  })

  it('measures point hit-tests and viewport queries on 2,000 items well under 1 ms', () => {
    // The seeded board generator (perf/generateBoard.ts) lays out 2,000 items at the sizes docs and post-its take.
    const plan = generateBoard(2000, 0)
    const random = seeded(42)
    const index = createSpatialIndex()
    plan.nodes.forEach((node, i) => {
      const doc = node.kind === 'doc'
      index.insert(`node-${i}`, { x: node.x, y: node.y, w: doc ? 290 : 180, h: doc ? 230 : 150 })
    })
    const world = Math.max(...plan.nodes.map((node) => node.x)) + 400
    const viewport = { x: world * 0.3, y: world * 0.3, w: 1920, h: 1080 }
    const rounds = 2000

    let hits = 0
    const pointStart = performance.now()
    for (let i = 0; i < rounds; i++) hits += index.queryPoint(random() * world, random() * world, 4).length
    const pointMs = (performance.now() - pointStart) / rounds

    let found = 0
    const rectStart = performance.now()
    for (let i = 0; i < rounds; i++) found += index.queryRect(viewport).length
    const rectMs = (performance.now() - rectStart) / rounds

    if (process.env.SCENE_PERF_LOG) process.stdout.write(`spatial: queryPoint ${pointMs.toFixed(4)} ms, queryRect ${rectMs.toFixed(4)} ms (hits ${hits / rounds}, viewport ${found / rounds})\n`)
    // The budget is 1 ms. The assertion is looser so a loaded CI runner does not flake.
    expect(pointMs).toBeLessThan(1)
    expect(rectMs).toBeLessThan(1)
  })
})

describe('geometry', () => {
  it('bounds a rotated rectangle by its turned box', () => {
    const turned = rotatedBounds({ x: 0, y: 0, w: 100, h: 0 }, Math.PI / 2)
    expect(turned.w).toBeCloseTo(0, 6)
    expect(turned.h).toBeCloseTo(100, 6)
    expect(turned.x).toBeCloseTo(50, 6)
    expect(rotatedBounds({ x: 1, y: 2, w: 3, h: 4 }, 0)).toEqual({ x: 1, y: 2, w: 3, h: 4 })
  })

  it('measures distance from a point to a box', () => {
    expect(distanceToRect(5, 5, { x: 0, y: 0, w: 10, h: 10 })).toBe(0)
    expect(distanceToRect(13, 14, { x: 0, y: 0, w: 10, h: 10 })).toBe(5)
  })
})
