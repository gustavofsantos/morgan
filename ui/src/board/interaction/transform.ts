// Transform handles on the selection (#152), as pure rules: which handle is under the pointer, and the
// box a handle drag gives. Shift keeps the ratio, Alt resizes from the centre, and a kind's minimum
// size always holds. No DOM and no machines: the selection machine and the chrome painter ask.

export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export type ResizeKeys = { shift: boolean; alt: boolean }

type Direction = { x: -1 | 0 | 1; y: -1 | 0 | 1 }

/** Which way each handle grows the box: -1 moves the left or top side, 1 the right or bottom one. */
const DIRECTIONS: Record<Handle, Direction> = {
  nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 },
  se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
}

export const HANDLES = Object.keys(DIRECTIONS) as Handle[]
export const CORNERS: readonly Handle[] = ['nw', 'ne', 'se', 'sw']

/** Side of a corner handle's square, in screen pixels. */
export const HANDLE_SIZE = 8
/** Screen pixels around a corner's centre, and on either side of an edge, that still grab it. */
const HANDLE_REACH = 6

/** The cursor a handle shows. */
export const HANDLE_CURSORS: Record<Handle, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
}

/** Where a handle sits on the box, in world coordinates. */
export function handlePoint(box: Box, handle: Handle): Point {
  const { x, y } = DIRECTIONS[handle]
  return { x: box.x + ((x + 1) / 2) * box.w, y: box.y + ((y + 1) / 2) * box.h }
}

function nearCorner(box: Box, point: Point, reach: number): Handle | undefined {
  return CORNERS.find((handle) => {
    const at = handlePoint(box, handle)
    return Math.abs(point.x - at.x) <= reach && Math.abs(point.y - at.y) <= reach
  })
}

function nearEdge(box: Box, point: Point, reach: number): Handle | undefined {
  const withinX = point.x >= box.x && point.x <= box.x + box.w
  const withinY = point.y >= box.y && point.y <= box.y + box.h
  if (withinX && Math.abs(point.y - box.y) <= reach) return 'n'
  if (withinX && Math.abs(point.y - (box.y + box.h)) <= reach) return 's'
  if (withinY && Math.abs(point.x - box.x) <= reach) return 'w'
  if (withinY && Math.abs(point.x - (box.x + box.w)) <= reach) return 'e'
  return undefined
}

/** The handle under a world point: corners first, then the four edges along their whole length. */
export function handleAt(box: Box, point: Point, scale: number): Handle | undefined {
  const reach = HANDLE_REACH / scale
  return nearCorner(box, point, reach) ?? nearEdge(box, point, reach)
}

/** Where a side lands: the moved side keeps the opposite one fixed; an unmoved axis, or Alt, keeps the centre. */
function place(axis: { start: number; size: number; next: number }, at: { direction: number; centre: boolean }): number {
  const { start, size, next } = axis
  if (at.centre || at.direction === 0) return start + (size - next) / 2
  return at.direction < 0 ? start + size - next : start
}

function ratioScale(box: Box, { direction, size }: { direction: Direction; size: { w: number; h: number } }, minimum: { w: number; h: number }): number {
  const sx = size.w / box.w
  const sy = size.h / box.h
  const along = direction.x === 0 ? sy : sx
  const scale = direction.x !== 0 && direction.y !== 0 ? Math.max(sx, sy) : along
  return Math.max(scale, minimum.w / box.w, minimum.h / box.h)
}

export type HandleDrag = { handle: Handle; delta: Point }

/** The box after dragging a handle by `delta` (world units). */
export function resizeBox(box: Box, { handle, delta }: HandleDrag, rules: ResizeKeys & { minimum: { w: number; h: number } }): Box {
  const direction = DIRECTIONS[handle]
  const k = rules.alt ? 2 : 1
  let w = Math.max(rules.minimum.w, box.w + direction.x * delta.x * k)
  let h = Math.max(rules.minimum.h, box.h + direction.y * delta.y * k)
  if (rules.shift && box.w > 0 && box.h > 0) {
    const scale = ratioScale(box, { direction, size: { w, h } }, rules.minimum)
    w = box.w * scale
    h = box.h * scale
  }
  return {
    x: place({ start: box.x, size: box.w, next: w }, { direction: direction.x, centre: rules.alt }),
    y: place({ start: box.y, size: box.h, next: h }, { direction: direction.y, centre: rules.alt }),
    w,
    h,
  }
}
