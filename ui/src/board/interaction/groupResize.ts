// Resizing the selection's box (#158), as pure rules. Dragging a handle of the box around several
// items resizes the box with the one-item rules (transform.ts) and maps every item into it: positions
// and sizes scale with the box. An item with one size (a session) keeps its size; its centre moves
// with the box. The box never gets so small that a resizable item would go under its kind's minimum.
// One item is the same rule with the box being the item, so one gesture covers both.
import { resizeBox, type Box, type HandleDrag, type ResizeKeys } from './transform'

type Size = { w: number; h: number }

/** An item in the gesture: its box, and its kind's minimum size, or null when it has one size. */
export type ScaledItem = Box & { id: string; minimum: Size | null }

/** The box around the items. */
export function boundsOf(items: readonly Box[]): Box {
  const left = Math.min(...items.map((item) => item.x))
  const top = Math.min(...items.map((item) => item.y))
  const right = Math.max(...items.map((item) => item.x + item.w))
  const bottom = Math.max(...items.map((item) => item.y + item.h))
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** The smallest box that keeps every resizable item at or above its minimum. */
export function groupMinimum(frame: Box, items: readonly ScaledItem[]): Size {
  let w = 0
  let h = 0
  for (const item of items) {
    if (!item.minimum) continue
    // Multiplied first, so one item's minimum comes back exact.
    w = Math.max(w, item.w > 0 ? (frame.w * item.minimum.w) / item.w : item.minimum.w)
    h = Math.max(h, item.h > 0 ? (frame.h * item.minimum.h) / item.h : item.minimum.h)
  }
  return { w, h }
}

type Span = { start: number; size: number }

/** Multiplies before dividing, so a span the box's own size maps exactly (290 × 320 / 290 is 320). */
const scaled = (length: number, span: { from: Span; to: Span }) => (span.from.size > 0 ? (length * span.to.size) / span.from.size : length)

/** One axis of an item, mapped from the box it was in (`from`) to the box it is in now (`to`). */
function along(axis: Span, span: { from: Span; to: Span }, fixed: boolean): Span {
  const { from, to } = span
  if (!fixed) return { start: to.start + scaled(axis.start - from.start, span), size: scaled(axis.size, span) }
  const centre = to.start + scaled(axis.start + axis.size / 2 - from.start, span)
  return { start: centre - axis.size / 2, size: axis.size }
}

/** Every item mapped from `from` (the box at the press) into `to`. */
export function scaleItems(from: Box, to: Box, items: readonly ScaledItem[]): (Box & { id: string })[] {
  const spanX = { from: { start: from.x, size: from.w }, to: { start: to.x, size: to.w } }
  const spanY = { from: { start: from.y, size: from.h }, to: { start: to.y, size: to.h } }
  return items.map((item) => {
    const fixed = item.minimum === null
    const x = along({ start: item.x, size: item.w }, spanX, fixed)
    const y = along({ start: item.y, size: item.h }, spanY, fixed)
    return { id: item.id, x: x.start, y: y.start, w: x.size, h: y.size }
  })
}

/** The items after dragging a handle of their box by `drag.delta`. */
export function resizeItems(items: readonly ScaledItem[], drag: HandleDrag, keys: ResizeKeys): (Box & { id: string })[] {
  const frame = boundsOf(items)
  const next = resizeBox(frame, drag, { ...keys, minimum: groupMinimum(frame, items) })
  return scaleItems(frame, next, items)
}
