// Where comment cards sit in a margin: each wants the top of its anchor, cards never overlap, and the
// open card keeps its place while the others move around it (Google Docs, Figma).
export type Slot = { id: string; top: number; height: number }
type Options = { gap?: number; pinned?: string | null }

export function stackTops(slots: readonly Slot[], { gap = 8, pinned = null }: Options = {}): Map<string, number> {
  const sorted = slots.toSorted((a, b) => a.top - b.top)
  const pin = pinned === null ? -1 : sorted.findIndex((slot) => slot.id === pinned)
  const tops = new Map<string, number>()
  let edge = Number.NEGATIVE_INFINITY
  for (const slot of sorted.slice(Math.max(pin, 0))) {
    const top = Math.max(slot.top, edge)
    tops.set(slot.id, top)
    edge = top + slot.height + gap
  }
  let limit = pin > 0 ? (tops.get(sorted[pin].id) ?? 0) - gap : Number.POSITIVE_INFINITY
  for (const slot of sorted.slice(0, Math.max(pin, 0)).toReversed()) {
    const top = Math.min(slot.top, limit - slot.height)
    tops.set(slot.id, top)
    limit = top - gap
  }
  // Cards pushed above the margin: stack from the top instead.
  return Math.min(...tops.values()) < 0 ? stackTops(slots, { gap }) : tops
}
