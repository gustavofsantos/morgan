// Bounds of a placed item for the spatial index. An item's (x, y) is its top-left before rotation;
// it turns about its centre by `rotation` radians, so its bounds are the axis-aligned box around the turned rectangle.

export type Rect = { x: number; y: number; w: number; h: number }

export function rotatedBounds(rect: Rect, rotation: number): Rect {
  if (rotation === 0) return rect
  const cos = Math.abs(Math.cos(rotation))
  const sin = Math.abs(Math.sin(rotation))
  const halfW = (rect.w * cos + rect.h * sin) / 2
  const halfH = (rect.w * sin + rect.h * cos) / 2
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  return { x: cx - halfW, y: cy - halfH, w: halfW * 2, h: halfH * 2 }
}

export const intersects = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h

/** Distance from a point to a rectangle; 0 inside. */
export function distanceToRect(x: number, y: number, rect: Rect): number {
  const dx = Math.max(rect.x - x, 0, x - (rect.x + rect.w))
  const dy = Math.max(rect.y - y, 0, y - (rect.y + rect.h))
  return Math.hypot(dx, dy)
}
