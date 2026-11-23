// The shape table (#155).
import { describe, expect, it } from 'vitest'
import type { Box } from './interaction/transform'
import { DEFAULT_SHAPE, onShape, SHAPES, shapeSpec, SHAPE_MINIMUM } from './shapes'

const box: Box = { x: 100, y: 50, w: 160, h: 100 }
const centre = { x: 180, y: 100 }

/** A context that records the calls a shape's outline makes. */
function recorder() {
  const calls: string[] = []
  const ctx = new Proxy({}, { get: (_, name: string) => (...args: unknown[]) => calls.push(`${name}:${args.length}`) }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

describe('shape table', () => {
  it('lists the eight shape types the core knows, rectangle first', () => {
    expect(SHAPES.map((spec) => spec.name)).toEqual(['rectangle', 'rounded', 'ellipse', 'diamond', 'triangle', 'parallelogram', 'cylinder', 'sticky'])
    expect(DEFAULT_SHAPE).toBe(SHAPES[0].name)
    expect(new Set(SHAPES.map((spec) => spec.label)).size).toBe(SHAPES.length)
  })

  it('gives each type a default size above the minimum, an outline, and a text box inside it', () => {
    for (const spec of SHAPES) {
      expect(spec.size.w).toBeGreaterThan(SHAPE_MINIMUM.w)
      expect(spec.size.h).toBeGreaterThan(SHAPE_MINIMUM.h)
      const { ctx, calls } = recorder()
      spec.trace(ctx, box)
      expect(calls.length, spec.name).toBeGreaterThan(0)
      const text = spec.textBox(box)
      expect(text.w, spec.name).toBeGreaterThan(0)
      expect(text.h, spec.name).toBeGreaterThan(0)
      expect(text.x, spec.name).toBeGreaterThanOrEqual(box.x)
      expect(text.y, spec.name).toBeGreaterThanOrEqual(box.y)
      expect(text.x + text.w, spec.name).toBeLessThanOrEqual(box.x + box.w)
      expect(text.y + text.h, spec.name).toBeLessThanOrEqual(box.y + box.h)
      expect(onShape(spec.name, box, centre), spec.name).toBe(true)
    }
  })

  it('draws a database with a rim line, and no other type has one', () => {
    expect(SHAPES.filter((spec) => spec.detail).map((spec) => spec.name)).toEqual(['cylinder'])
  })

  it('hits an outline, not only its box: a diamond, an ellipse, a triangle and a parallelogram leave the corners free', () => {
    const corner = { x: box.x + 2, y: box.y + 2 }
    expect(onShape('rectangle', box, corner)).toBe(true)
    expect(onShape('sticky', box, corner)).toBe(true)
    for (const name of ['diamond', 'ellipse', 'triangle']) expect(onShape(name, box, corner), name).toBe(false)
    expect(onShape('parallelogram', box, corner)).toBe(false)
    expect(onShape('parallelogram', box, { x: box.x + box.w - 2, y: box.y + box.h - 2 })).toBe(false)
    expect(onShape('triangle', box, { x: box.x + box.w / 2, y: box.y + box.h - 4 })).toBe(true)
    expect(onShape('diamond', box, { x: box.x - 1, y: centre.y })).toBe(false)
  })

  it('draws a type from a newer build as the default', () => {
    expect(shapeSpec('hexagon').name).toBe(DEFAULT_SHAPE)
    expect(onShape('hexagon', box, centre)).toBe(true)
  })
})
