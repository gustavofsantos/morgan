/**
 * A diagram's geometry, with no store in it. Members sit relative to their frame; a new member takes
 * the first free place, and the frame grows, never shrinks, so every member keeps a margin. The same
 * numbers and rules as the Rust core's `frame` module.
 */

/** A member's width; its height is one line and grows to three. */
export const MEMBER_W = 180
export const MEMBER_H = 76
/** The frame a new diagram gets. */
export const FRAME_W = 840
export const FRAME_H = 650
/** The least size a frame is ever drawn at. */
export const FRAME_MIN_W = 320
export const FRAME_MIN_H = 200
/** The space a member keeps to its frame's edge. */
export const MARGIN = 40
/** How far a new member is put from the member it is linked to. */
export const LINK_DISTANCE = 220
/** The vertical step of the search for a free place. */
const ROW = 100
/** Members keep this gap between their edges. */
const GAP = 8
/** How many steps the search for a free place takes. */
const STEPS = 30

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

/** A member's box at `x`, `y`, relative to its frame. */
export function memberRect(x: number, y: number): Rect {
  return { x, y, w: MEMBER_W, h: MEMBER_H }
}

/** Whether two boxes are closer than the gap. */
export function crowds(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP
}

/**
 * The first place, from `start` outwards, where a member crowds none of `taken`: `start` itself, then
 * steps of {@link LINK_DISTANCE} to the right, below, left and above, and diagonals.
 */
export function freePlace(start: Point, taken: Rect[]): Point {
  for (const point of spiral(start)) {
    const here = memberRect(point.x, point.y)
    if (!taken.some((rect) => crowds(here, rect))) return point
  }
  return start
}

function* spiral(start: Point): Generator<Point> {
  yield start
  for (let step = 1; step <= STEPS; step++) {
    const dx = LINK_DISTANCE * step
    const dy = ROW * step
    const { x, y } = start
    const ring: Point[] = [
      { x: x + dx, y }, { x, y: y + dy }, { x: x - dx, y }, { x, y: y - dy },
      { x: x + dx, y: y + dy }, { x: x + dx, y: y - dy }, { x: x - dx, y: y + dy }, { x: x - dx, y: y - dy },
    ]
    yield* ring
  }
}

/** How a frame changes so every member keeps {@link MARGIN}: members move by `dx`, `dy` inside it. */
export interface Fit {
  dx: number
  dy: number
  w: number
  h: number
}

/** The fit of a `w` × `h` frame around `members`; null without members. */
export function fit(w: number, h: number, members: Rect[]): Fit | null {
  if (members.length === 0) return null
  const dx = Math.max(MARGIN - Math.min(...members.map((member) => member.x)), 0)
  const dy = Math.max(MARGIN - Math.min(...members.map((member) => member.y)), 0)
  const right = Math.max(...members.map((member) => member.x + member.w))
  const bottom = Math.max(...members.map((member) => member.y + member.h))
  return {
    dx,
    dy,
    w: Math.max(w + dx, right + dx + MARGIN, FRAME_MIN_W),
    h: Math.max(h + dy, bottom + dy + MARGIN, FRAME_MIN_H),
  }
}
