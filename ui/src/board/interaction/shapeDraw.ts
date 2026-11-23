// Drawing a shape with the Shape tool (#155), as pure rules: a click places the type's default size
// centred on the point; a drag draws the box between press and pointer; Shift keeps the type's ratio.
// Alt draws from the press as the centre, like a resize. The box never goes below the shape minimum.
import { shapeSpec, SHAPE_MINIMUM } from '../shapes'
import { screenToWorld, type ShapeDraft, type View } from '../viewport'
import type { Box, Point, ResizeKeys } from './transform'

type Size = { w: number; h: number }

/** The box of a click: the default size, centred on the point. */
export function clickBox(at: Point, size: Size): Box {
  return { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h }
}

/** Grows the extent to the ratio of `size` without shrinking either side. */
function keepRatio(extent: Size, size: Size): Size {
  const scale = Math.max(extent.w / size.w, extent.h / size.h)
  return { w: size.w * scale, h: size.h * scale }
}

/** The box a drag from `from` to `to` draws, for a shape type whose default size is `size`. */
export function dragBox(drag: { from: Point; to: Point; size: Size }, keys: ResizeKeys): Box {
  const { from, to, size } = drag
  const sign = { x: to.x < from.x ? -1 : 1, y: to.y < from.y ? -1 : 1 }
  const reach = { w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) }
  const extent = keys.shift ? keepRatio(reach, size) : reach
  const w = Math.max(SHAPE_MINIMUM.w, keys.alt ? extent.w * 2 : extent.w)
  const h = Math.max(SHAPE_MINIMUM.h, keys.alt ? extent.h * 2 : extent.h)
  if (keys.alt) return { x: from.x - w / 2, y: from.y - h / 2, w, h }
  return { x: sign.x < 0 ? from.x - w : from.x, y: sign.y < 0 ? from.y - h : from.y, w, h }
}

/**
 * The outline the Shape tool shows: the box being dragged, or where a click would place the type's
 * default size under the pointer (`hover`, in board pixels). Nothing when the pointer is elsewhere.
 */
export function shapeOutline(facts: { draft: ShapeDraft | null; shape: string; hover: Point | null; view: View }): { shape: string; box: Box } | null {
  const { draft, shape, hover, view } = facts
  if (draft) return { shape: draft.shape, box: draft }
  if (!hover) return null
  return { shape, box: clickBox(screenToWorld(view, hover.x, hover.y), shapeSpec(shape).size) }
}
