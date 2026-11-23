// The shape table (#155): every shape type in one place, so a new one is one entry. Each knows its
// name, label, default size, how to trace its outline on a canvas, whether a point is inside it, and
// where its text goes. The core's table is `crates/morgan-core/src/shapes.rs`: add a type to both.
import type { Box } from './interaction/transform'

export type Point = { x: number; y: number }

export type ShapeSpec = {
  name: string
  /** What a person calls it in the picker. */
  label: string
  size: { w: number; h: number }
  /** Adds the outline to the current path; the caller fills and strokes it. */
  trace: (ctx: CanvasRenderingContext2D, box: Box) => void
  /** Strokes inner lines the outline lacks (a cylinder's rim). */
  detail?: (ctx: CanvasRenderingContext2D, box: Box) => void
  /** Whether a world point is on the shape, for a click or a marquee; the box when absent. */
  inside?: (box: Box, point: Point) => boolean
  /** The area text is laid out in. */
  textBox: (box: Box) => Box
}

/** The smallest a shape may be resized to. */
export const SHAPE_MINIMUM = { w: 32, h: 32 }
export const DEFAULT_SHAPE = 'rectangle'

const inset = (box: Box, x: number, y = x): Box => ({ x: box.x + x, y: box.y + y, w: Math.max(0, box.w - 2 * x), h: Math.max(0, box.h - 2 * y) })
const within = (box: Box, point: Point) => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h

function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  ctx.moveTo(points[0].x, points[0].y)
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y)
  ctx.closePath()
}

function insidePolygon(points: readonly Point[], point: Point): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

const diamond = (b: Box): Point[] => [{ x: b.x + b.w / 2, y: b.y }, { x: b.x + b.w, y: b.y + b.h / 2 }, { x: b.x + b.w / 2, y: b.y + b.h }, { x: b.x, y: b.y + b.h / 2 }]
const triangle = (b: Box): Point[] => [{ x: b.x + b.w / 2, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }]
const skew = (b: Box) => Math.min(b.w * 0.2, 40)
const parallelogram = (b: Box): Point[] => [
  { x: b.x + skew(b), y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w - skew(b), y: b.y + b.h }, { x: b.x, y: b.y + b.h },
]
/** A cylinder's cap: the ellipse's vertical radius. */
const cap = (b: Box) => Math.min(b.h * 0.15, 24)

const insideEllipse = (b: Box, p: Point) => ((p.x - b.x - b.w / 2) / (b.w / 2)) ** 2 + ((p.y - b.y - b.h / 2) / (b.h / 2)) ** 2 <= 1

function traceCylinder(ctx: CanvasRenderingContext2D, b: Box) {
  const ry = cap(b)
  ctx.moveTo(b.x, b.y + ry)
  ctx.ellipse(b.x + b.w / 2, b.y + ry, b.w / 2, ry, 0, Math.PI, 2 * Math.PI)
  ctx.lineTo(b.x + b.w, b.y + b.h - ry)
  ctx.ellipse(b.x + b.w / 2, b.y + b.h - ry, b.w / 2, ry, 0, 0, Math.PI)
  ctx.closePath()
}

const rect = (name: string, label: string, options: { size: ShapeSpec['size']; radius: (box: Box) => number }): ShapeSpec => ({
  name, label, size: options.size,
  trace: (ctx, box) => ctx.roundRect(box.x, box.y, box.w, box.h, options.radius(box)),
  textBox: (box) => inset(box, 10),
})

/** In the picker's order; the first is the default. Keep in step with the core's table. */
export const SHAPES: readonly ShapeSpec[] = [
  rect('rectangle', 'Rectangle', { size: { w: 160, h: 100 }, radius: () => 0 }),
  rect('rounded', 'Rounded rectangle', { size: { w: 160, h: 100 }, radius: (box) => Math.min(16, box.w / 2, box.h / 2) }),
  {
    name: 'ellipse', label: 'Ellipse', size: { w: 160, h: 100 },
    trace: (ctx, b) => ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, 2 * Math.PI),
    inside: insideEllipse,
    textBox: (b) => inset(b, b.w * 0.15, b.h * 0.15),
  },
  {
    name: 'diamond', label: 'Diamond', size: { w: 160, h: 120 },
    trace: (ctx, b) => polygon(ctx, diamond(b)),
    inside: (b, p) => insidePolygon(diamond(b), p),
    textBox: (b) => inset(b, b.w * 0.25, b.h * 0.25),
  },
  {
    name: 'triangle', label: 'Triangle', size: { w: 140, h: 120 },
    trace: (ctx, b) => polygon(ctx, triangle(b)),
    inside: (b, p) => insidePolygon(triangle(b), p),
    textBox: (b) => ({ x: b.x + b.w * 0.25, y: b.y + b.h * 0.45, w: b.w * 0.5, h: b.h * 0.5 }),
  },
  {
    name: 'parallelogram', label: 'Parallelogram', size: { w: 180, h: 100 },
    trace: (ctx, b) => polygon(ctx, parallelogram(b)),
    inside: (b, p) => insidePolygon(parallelogram(b), p),
    textBox: (b) => inset(b, skew(b) + 4, 8),
  },
  {
    name: 'cylinder', label: 'Database', size: { w: 120, h: 140 },
    trace: traceCylinder,
    detail: (ctx, b) => {
      ctx.beginPath()
      ctx.ellipse(b.x + b.w / 2, b.y + cap(b), b.w / 2, cap(b), 0, 0, Math.PI)
    },
    textBox: (b) => ({ x: b.x + 10, y: b.y + cap(b) * 2, w: Math.max(0, b.w - 20), h: Math.max(0, b.h - cap(b) * 3) }),
  },
  rect('sticky', 'Sticky', { size: { w: 140, h: 140 }, radius: () => 4 }),
]

const BY_NAME = new Map(SHAPES.map((spec) => [spec.name, spec]))

/** A shape type's spec. A type from a newer build draws as the default. */
export function shapeSpec(name: string): ShapeSpec {
  return BY_NAME.get(name) ?? (BY_NAME.get(DEFAULT_SHAPE) as ShapeSpec)
}

/** Whether a world point is on a shape (its outline, not only its box). */
export function onShape(name: string, box: Box, point: Point): boolean {
  return within(box, point) && (shapeSpec(name).inside?.(box, point) ?? true)
}
