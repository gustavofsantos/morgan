// Connector geometry (#156): anchors, routes and points along a line, without a canvas.
import { describe, expect, it } from 'vitest'
import { anchorDots, anchorPoint, nearestSide, outlinePoint, placeEnds, sideOf } from './ends'
import { arrivalAngle, nearestOn, pointAlong, polyline, routeOf, STUB } from './route'
import { connectionOf, endField, endOf, styleOf } from './spec'

// The checkout flow: "Checkout" at the left, the "Paid?" decision to its right.
const checkout = { x: 0, y: 0, w: 200, h: 100 }
const paid = { x: 400, y: 0, w: 160, h: 120 }
const boxes: Record<string, typeof checkout> = { checkout, paid }
const boxOf = (id: string) => boxes[id]

describe('anchors', () => {
  it('puts named anchors on side middles, the centre at the centre, and points on the outline', () => {
    expect(anchorPoint(checkout, 'top', { x: 0, y: 0 })).toEqual({ point: { x: 100, y: 0 }, dir: { x: 0, y: -1 } })
    expect(anchorPoint(checkout, 'center', { x: 0, y: 0 })).toEqual({ point: { x: 100, y: 50 }, dir: { x: 0, y: 0 } })
    expect(anchorPoint(checkout, { x: 1, y: 0.25 }, { x: 0, y: 0 })).toEqual({ point: { x: 200, y: 25 }, dir: { x: 1, y: 0 } })
    expect(anchorPoint(checkout, undefined, { x: 100, y: 500 }).point).toEqual({ x: 100, y: 100 })
    expect(outlinePoint(checkout, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 })
  })
  it('puts ends on a shape’s own outline, not its box', () => {
    // A diamond: the box corner is off the shape, so an end aimed at it moves in to the edge.
    const diamond = { ...paid, inside: (p: { x: number; y: number }) => Math.abs(p.x - 480) / 80 + Math.abs(p.y - 60) / 60 <= 1 }
    const { point } = anchorPoint(diamond, undefined, { x: 1000, y: 600 })
    expect(Math.abs(point.x - 480) / 80 + Math.abs(point.y - 60) / 60).toBeCloseTo(1, 2)
    expect(anchorPoint(diamond, 'left', { x: 0, y: 0 }).point).toEqual({ x: 400, y: 60 })
  })
  it('knows sides and the nearest anchor dot', () => {
    expect(sideOf(checkout, { x: 0, y: 40 })).toBe('left')
    expect(sideOf(checkout, { x: 100, y: 0 })).toBe('top')
    expect(sideOf(checkout, { x: 100, y: 100 })).toBe('bottom')
    expect(nearestSide(checkout, { x: 190, y: 50 })).toBe('right')
    expect(anchorDots(checkout).map((dot) => dot.side)).toEqual(['top', 'right', 'bottom', 'left'])
  })
  it('places both ends, aiming unset anchors at each other, and gives up on a missing item', () => {
    const ends = placeEnds({ from: { id: 'checkout' }, to: { id: 'paid', anchor: 'left' } }, boxOf)!
    expect(ends.from.point.x).toBe(200)
    expect(ends.from.point.y).toBeCloseTo(52.63)
    expect(ends.to).toMatchObject({ point: { x: 400, y: 60 }, dir: { x: -1, y: 0 }, box: paid })
    const free = placeEnds({ from: { x: -100, y: 300 }, to: { id: 'checkout' } }, boxOf)!
    expect(free.from).toEqual({ point: { x: -100, y: 300 }, dir: { x: 0, y: 0 }, box: null })
    expect(placeEnds({ from: { id: 'gone' }, to: { id: 'paid' } }, boxOf)).toBeUndefined()
  })
})

describe('routes', () => {
  const ends = placeEnds({ from: { id: 'checkout', anchor: 'right' }, to: { id: 'paid', anchor: 'left' } }, boxOf)!
  it('runs straight between the ends', () => {
    expect(routeOf('straight', ends)).toEqual({ kind: 'line', points: [{ x: 200, y: 50 }, { x: 400, y: 60 }], middle: null })
  })
  it('runs an elbow out of each side, with a middle segment the bend moves', () => {
    const route = routeOf('elbow', ends)
    expect(route.kind).toBe('line')
    if (route.kind !== 'line') return
    expect(route.points[1]).toEqual({ x: 200 + STUB, y: 50 })
    expect(route.points.at(-2)).toEqual({ x: 400 - STUB, y: 60 })
    expect(route.middle).toEqual({ index: 2, axis: 'x' })
    expect(route.points[2].x).toBe(300)
    const bent = routeOf('elbow', ends, 30)
    expect(bent.kind === 'line' && bent.points[2].x).toBe(330)
    for (let i = 1; i < route.points.length; i++) {
      const [a, b] = [route.points[i - 1], route.points[i]]
      expect(a.x === b.x || a.y === b.y).toBe(true)
    }
  })
  it('goes round an end item instead of through it', () => {
    // The end item sits behind the start's right side: the line must not cross "Checkout".
    const behind = placeEnds({ from: { id: 'checkout', anchor: 'right' }, to: { id: 'checkout2', anchor: 'left' } }, (id) => (id === 'checkout2' ? { x: -300, y: 0, w: 100, h: 100 } : boxOf(id)))!
    const route = routeOf('elbow', behind)
    const line = polyline(route)
    const crossesCheckout = line.some((p, i) => i > 0 && Math.min(p.y, line[i - 1].y) < 99 && Math.max(p.y, line[i - 1].y) > 1 && p.x > 1 && p.x < 199 && line[i - 1].x > 1 && line[i - 1].x < 199)
    expect(crossesCheckout).toBe(false)
  })
  it('curves with handles along the sides, and sends free ends toward the other end', () => {
    const route = routeOf('curved', ends)
    expect(route.kind).toBe('curve')
    const [, c1, c2] = route.points
    expect([c1.y, c2.y]).toEqual([50, 60])
    expect(c1.x).toBeCloseTo(280, 0)
    expect(c2.x).toBeCloseTo(320, 0)
    expect(polyline(route)).toHaveLength(25)
    const free = placeEnds({ from: { x: 0, y: 500 }, to: { x: 0, y: 300 } }, boxOf)!
    expect(routeOf('elbow', free).kind).toBe('line')
    const curve = routeOf('curved', free)
    expect(curve.kind === 'curve' && curve.points[1]).toEqual({ x: 0, y: 420 })
  })
  it('measures along a line, finds the nearest point, and the arrival angle', () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]
    expect(pointAlong(line, 0.25)).toEqual({ x: 50, y: 0 })
    expect(pointAlong(line, 2)).toEqual({ x: 100, y: 100 })
    expect(nearestOn(line, { x: 110, y: 50 })).toEqual({ distance: 10, t: 0.75 })
    expect(arrivalAngle(line)).toBeCloseTo(Math.PI / 2)
    expect(arrivalAngle([{ x: 5, y: 5 }, { x: 5, y: 5 }])).toBe(0)
    expect(pointAlong([{ x: 1, y: 1 }], 0.5)).toEqual({ x: 1, y: 1 })
  })
})

describe('reading a connector record', () => {
  it('reads ends leniently and writes them back', () => {
    expect(endOf({ id: 'a', anchor: 'nowhere' })).toEqual({ id: 'a' })
    expect(endOf({ id: 'a', anchor: { x: 0.5, y: 2 } })).toEqual({ id: 'a' })
    expect(endOf({ x: 'one' })).toBeUndefined()
    expect(endOf(null)).toBeUndefined()
    expect(endField({ id: 'a' })).toEqual({ id: 'a' })
    expect(endField({ id: 'a', anchor: 'top' })).toEqual({ id: 'a', anchor: 'top' })
    expect(endField({ x: 1, y: 2 })).toEqual({ x: 1, y: 2 })
    expect(connectionOf('c', { from: { id: 'a' }, to: 'b' })).toBeUndefined()
  })
  it('falls back to defaults for values this build does not know', () => {
    expect(styleOf({ stroke: 'magenta', stroke_width: 3, dash: 'wavy', opacity: 0 })).toEqual({ stroke: null, strokeWidth: 1.5, dash: 'solid', opacity: 1 })
    expect(connectionOf('c', { from: { id: 'a' }, to: { id: 'b' }, arrows: 'both', label_at: 3, bend: 'x' })).toMatchObject({ arrows: { from: 'none', to: 'none' }, labelAt: 0.5, bend: 0 })
  })
})
