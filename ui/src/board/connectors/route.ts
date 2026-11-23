// How a connector's line runs between its placed ends (#156): straight, elbow (orthogonal, leaving
// and entering each item along its side and not crossing either end item) or curved (a cubic whose
// handles leave along the sides). Pure: the renderer draws a route, hit-testing and the label use its
// polyline.
import type { Box, PlacedEnd } from './ends'
import type { Point, Routing } from './spec'

/** An elbow's middle segment: which points it joins and the axis a drag moves it along. */
export type Middle = { index: number; axis: 'x' | 'y' }

export type Route =
  | { kind: 'line'; points: Point[]; middle: Middle | null }
  | { kind: 'curve'; points: [Point, Point, Point, Point] }

/** How far an elbow runs straight out of an item before it turns. */
export const STUB = 20
const CURVE_SAMPLES = 24

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a: Point, b: Point, k = 1): Point => ({ x: a.x + b.x * k, y: a.y + b.y * k })
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6

/** A free end leaves along the axis that points most at the other end. */
function direction(end: PlacedEnd, other: Point): Point {
  if (end.dir.x !== 0 || end.dir.y !== 0) return end.dir
  const d = sub(other, end.point)
  if (Math.abs(d.x) >= Math.abs(d.y)) return { x: Math.sign(d.x) || 1, y: 0 }
  return { x: 0, y: Math.sign(d.y) || 1 }
}

/** Whether an axis-aligned segment passes through the inside of a box (touching its edge is fine). */
function crosses(a: Point, b: Point, box: Box | null): boolean {
  if (!box) return false
  const inset = 1
  const left = Math.min(a.x, b.x)
  const right = Math.max(a.x, b.x)
  const top = Math.min(a.y, b.y)
  const bottom = Math.max(a.y, b.y)
  return right > box.x + inset && left < box.x + box.w - inset && bottom > box.y + inset && top < box.y + box.h - inset
}

function length(points: readonly Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  return total
}

type Candidate = { points: Point[]; middle: Middle | null }

/** Points between the two stubs: a middle segment along x or y (moved by `bend`), or one corner. */
function candidates(p1: Point, p3: Point, bend: number): Candidate[] {
  const midX = (p1.x + p3.x) / 2 + bend
  const midY = (p1.y + p3.y) / 2 + bend
  const routes: Candidate[] = [
    { points: [p1, { x: midX, y: p1.y }, { x: midX, y: p3.y }, p3], middle: { index: 1, axis: 'x' } },
    { points: [p1, { x: p1.x, y: midY }, { x: p3.x, y: midY }, p3], middle: { index: 1, axis: 'y' } },
  ]
  if (bend !== 0) return routes
  return [...routes, { points: [p1, { x: p3.x, y: p1.y }, p3], middle: null }, { points: [p1, { x: p1.x, y: p3.y }, p3], middle: null }]
}

/** A route's cost: crossing an end item or doubling back on a stub costs more than any length. */
function cost(candidate: Candidate, ends: { from: PlacedEnd; to: PlacedEnd; dirs: [Point, Point] }): number {
  const { points } = candidate
  let penalty = 0
  for (let i = 1; i < points.length; i++) {
    if (crosses(points[i - 1], points[i], ends.from.box) || crosses(points[i - 1], points[i], ends.to.box)) penalty++
  }
  const first = points[0]
  const last = points[points.length - 1]
  const out = points.find((point) => !same(point, first))
  if (out && dot(sub(out, first), ends.dirs[0]) < 0) penalty++
  const into = points.findLast((point) => !same(point, last))
  if (into && dot(sub(last, into), ends.dirs[1]) > 0) penalty++
  return penalty * 1e9 + length(points)
}

function elbow(from: PlacedEnd, to: PlacedEnd, bend: number): Route {
  const dirs: [Point, Point] = [direction(from, to.point), direction(to, from.point)]
  const p1 = add(from.point, dirs[0], STUB)
  const p3 = add(to.point, dirs[1], STUB)
  const [firstCandidate, ...others] = candidates(p1, p3, bend)
  let chosen = firstCandidate
  let bestCost = cost(firstCandidate, { from, to, dirs })
  for (const candidate of others) {
    const c = cost(candidate, { from, to, dirs })
    if (c < bestCost) {
      chosen = candidate
      bestCost = c
    }
  }
  const points = [from.point, ...chosen.points, to.point]
  const middle = chosen.middle && { index: chosen.middle.index + 1, axis: chosen.middle.axis }
  return { kind: 'line', points, middle }
}

function curve(from: PlacedEnd, to: PlacedEnd): Route {
  const reach = Math.min(200, Math.max(30, Math.hypot(to.point.x - from.point.x, to.point.y - from.point.y) * 0.4))
  const c1 = add(from.point, direction(from, to.point), reach)
  const c2 = add(to.point, direction(to, from.point), reach)
  return { kind: 'curve', points: [from.point, c1, c2, to.point] }
}

export function routeOf(routing: Routing, ends: { from: PlacedEnd; to: PlacedEnd }, bend = 0): Route {
  if (routing === 'elbow') return elbow(ends.from, ends.to, bend)
  if (routing === 'curved') return curve(ends.from, ends.to)
  return { kind: 'line', points: [ends.from.point, ends.to.point], middle: null }
}

function bezier(points: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t
  const [a, b, c, d] = points
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return { x: k[0] * a.x + k[1] * b.x + k[2] * c.x + k[3] * d.x, y: k[0] * a.y + k[1] * b.y + k[2] * c.y + k[3] * d.y }
}

/** The route as a polyline: a line's points, or a curve sampled finely enough to hit and measure. */
export function polyline(route: Route): Point[] {
  if (route.kind === 'line') return route.points
  return Array.from({ length: CURVE_SAMPLES + 1 }, (_, i) => bezier(route.points, i / CURVE_SAMPLES))
}

/** The point `t` (0 to 1) of the way along a polyline, by length. */
export function pointAlong(points: readonly Point[], t: number): Point {
  const total = length(points)
  let left = Math.max(0, Math.min(1, t)) * total
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const step = Math.hypot(b.x - a.x, b.y - a.y)
    if (left <= step && step > 0) return { x: a.x + ((b.x - a.x) * left) / step, y: a.y + ((b.y - a.y) * left) / step }
    left -= step
  }
  return points[points.length - 1]
}

function project(p: Point, a: Point, b: Point): { t: number; distance: number } {
  const d = sub(b, a)
  const lengthSq = dot(d, d)
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), d) / lengthSq))
  return { t, distance: Math.hypot(p.x - (a.x + t * d.x), p.y - (a.y + t * d.y)) }
}

/** The nearest point of a polyline to `p`: its distance and how far along the line it is (0 to 1). */
export function nearestOn(points: readonly Point[], p: Point): { distance: number; t: number } {
  const total = length(points) || 1
  let walked = 0
  let best = { distance: Infinity, t: 0 }
  for (let i = 1; i < points.length; i++) {
    const step = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    const hit = project(p, points[i - 1], points[i])
    if (hit.distance < best.distance) best = { distance: hit.distance, t: (walked + hit.t * step) / total }
    walked += step
  }
  return best
}

/** The direction the line arrives in at its last point, for an arrowhead. */
export function arrivalAngle(points: readonly Point[]): number {
  const end = points[points.length - 1]
  const before = points.findLast((point) => !same(point, end)) ?? end
  return Math.atan2(end.y - before.y, end.x - before.x)
}
