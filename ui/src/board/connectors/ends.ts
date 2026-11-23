// Where a connector's ends sit (#156): a bound end at its anchor on the item's box, a free end at its
// point, each with the direction the line leaves in (outward from the item's side). Pure, so the
// renderer, hit-testing and the tools agree. The core does not draw, so it needs none of this; if
// agents ever need anchor points, this moves to shared geometry (docs/ideas/whiteboard.md).
import { isBound, type Anchor, type BoardConnection, type ConnectorEnd, type Point, type Side } from './spec'

/** An item's box; `inside` is its outline when it is not the box (a diamond, an ellipse). */
export type Box = { x: number; y: number; w: number; h: number; inside?: ((point: Point) => boolean) | undefined }

/** One end as drawn: the point, its outward direction (zero for a free end), and the item's box. */
export type PlacedEnd = { point: Point; dir: Point; box: Box | null }

/** The box of a visible item, with a gesture's preview applied; undefined when it is not on the board. */
export type BoxOf = (id: string) => Box | undefined

const ZERO: Point = { x: 0, y: 0 }

const SIDE_DIRS: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }

export const centerOf = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })

/** The point where the ray from the box's centre toward `target` leaves the box. */
export function outlinePoint(box: Box, target: Point): Point {
  const origin = centerOf(box)
  const dx = target.x - origin.x
  const dy = target.y - origin.y
  const scale = Math.max(Math.abs(dx) / (box.w / 2), Math.abs(dy) / (box.h / 2))
  return scale > 0 && Number.isFinite(scale) ? { x: origin.x + dx / scale, y: origin.y + dy / scale } : origin
}

/** Steps of the search for a shape's outline along a ray: well under a pixel for any board item. */
const OUTLINE_STEPS = 16

/** Moves a point on the box in along the ray from the centre until it is on the shape's outline. */
function onOutline(box: Box, point: Point): Point {
  if (!box.inside || box.inside(point)) return point
  const origin = centerOf(box)
  let inner = 0
  let outer = 1
  for (let step = 0; step < OUTLINE_STEPS; step++) {
    const middle = (inner + outer) / 2
    if (box.inside({ x: origin.x + (point.x - origin.x) * middle, y: origin.y + (point.y - origin.y) * middle })) inner = middle
    else outer = middle
  }
  return { x: origin.x + (point.x - origin.x) * inner, y: origin.y + (point.y - origin.y) * inner }
}

/** The side of the box a point on (or near) its outline is on. */
export function sideOf(box: Box, point: Point): Side {
  const c = centerOf(box)
  const dx = (point.x - c.x) / Math.max(box.w / 2, 1e-6)
  const dy = (point.y - c.y) / Math.max(box.h / 2, 1e-6)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

/** The point of a named side's middle. */
export function sidePoint(box: Box, side: Side): Point {
  const c = centerOf(box)
  const dir = SIDE_DIRS[side]
  return { x: c.x + (dir.x * box.w) / 2, y: c.y + (dir.y * box.h) / 2 }
}

/** The four anchor dots a hovered item shows: its sides' middles. */
export const anchorDots = (box: Box): { side: Side; point: Point }[] =>
  (['top', 'right', 'bottom', 'left'] as const).map((side) => ({ side, point: sidePoint(box, side) }))

/** Where an anchor puts an end on `box`; `toward` is the other end, for an unset anchor or the centre. */
export function anchorPoint(box: Box, anchor: Anchor | undefined, toward: Point): { point: Point; dir: Point } {
  if (anchor === 'center') return { point: centerOf(box), dir: ZERO }
  if (typeof anchor === 'string') return { point: onOutline(box, sidePoint(box, anchor)), dir: SIDE_DIRS[anchor] }
  const target = anchor ? { x: box.x + anchor.x * box.w, y: box.y + anchor.y * box.h } : toward
  const point = outlinePoint(box, target)
  return { point: onOutline(box, point), dir: SIDE_DIRS[sideOf(box, point)] }
}

/** The nearest anchor for a point dropped on an item: the side whose middle is closest. */
export function nearestSide(box: Box, point: Point): Side {
  let best: Side = 'top'
  let distance = Infinity
  for (const { side, point: dot } of anchorDots(box)) {
    const d = Math.hypot(dot.x - point.x, dot.y - point.y)
    if (d < distance) {
      best = side
      distance = d
    }
  }
  return best
}

/** The point an end aims at from the other side: an item's centre or a free point. */
function aim(end: ConnectorEnd, boxOf: BoxOf): Point | undefined {
  if (!isBound(end)) return end
  const box = boxOf(end.id)
  return box && centerOf(box)
}

function place(end: ConnectorEnd, toward: Point, boxOf: BoxOf): PlacedEnd | undefined {
  if (!isBound(end)) return { point: end, dir: ZERO, box: null }
  const box = boxOf(end.id)
  return box && { ...anchorPoint(box, end.anchor, toward), box }
}

/** Both ends of a connection, or undefined when a bound item is not on the board. */
export function placeEnds(ends: BoardConnection['ends'], boxOf: BoxOf): { from: PlacedEnd; to: PlacedEnd } | undefined {
  const aimFrom = aim(ends.from, boxOf)
  const aimTo = aim(ends.to, boxOf)
  if (!aimFrom || !aimTo) return undefined
  const from = place(ends.from, aimTo, boxOf)
  const to = place(ends.to, aimFrom, boxOf)
  return from && to ? { from, to } : undefined
}
