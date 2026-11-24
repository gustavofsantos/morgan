// Where the comment popover of a board element sits: beside it, on the side with room, and inside the window.
type Box = { left: number; top: number; right: number }
type Size = { width: number; height: number }

const EDGE = 8
const GAP = 12
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))

/** Right of the element when it fits, else left of it; top-aligned with it. With no element, the top right. */
export function popoverPosition(anchor: Box | null, size: Size, viewport: Size): { left: number; top: number } {
  if (!anchor) return { left: viewport.width - size.width - 16, top: 72 }
  const right = anchor.right + GAP
  const left = right + size.width <= viewport.width - EDGE ? right : anchor.left - size.width - GAP
  return { left: clamp(left, EDGE, viewport.width - size.width - EDGE), top: clamp(anchor.top, EDGE, viewport.height - size.height - EDGE) }
}
