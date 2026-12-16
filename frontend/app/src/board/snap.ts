import type { Note } from '@morgan/protocol'

import { center, NEW_NOTE, noteBox } from './geometry'

/** How near, in screen pixels, a side must come to a size before it snaps to it. */
export const SNAP_PX = 8

/** A size a note can snap to: another note's (by id) or the size a new note starts at (id null). */
export interface SnapTarget { id: string | null; w: number; h: number }

/** What each side snapped to, if anything: the target's id, or null for the new-note size. */
export interface Snapped { w: { id: string | null } | null; h: { id: string | null } | null }

interface Size { w: number; h: number }

export const UNSNAPPED: Snapped = { w: null, h: null }

/**
 * The sizes a note being resized can snap to: the notes near the screen, nearest first, then the size a
 * new note starts at. Heights are as drawn, so a note matches the other as you see it.
 */
export function snapTargets(id: string, notes: Note[], heights: Record<string, number>): SnapTarget[] {
  const self = notes.find((note) => note.id === id)
  const middle = self == null ? { x: 0, y: 0 } : center(noteBox(self, heights))
  const away = (note: Note) => {
    const other = center(noteBox(note, heights))
    return Math.hypot(other.x - middle.x, other.y - middle.y)
  }
  const near = notes
    .filter((note) => note.id !== id)
    .toSorted((a, b) => away(a) - away(b))
    .map((note) => ({ id: note.id, w: note.w, h: noteBox(note, heights).h }))
  return [...near, { id: null, ...NEW_NOTE }]
}

/** Finds, for a side, the target closest to `value` within `tolerance`; on a tie the earlier (nearer) one. */
function within(targets: SnapTarget[], tolerance: number) {
  return (side: 'w' | 'h', value: number): SnapTarget | null => {
    let best: SnapTarget | null = null
    for (const target of targets) {
      const off = Math.abs(target[side] - value)
      if (off <= tolerance && (best == null || off < Math.abs(best[side] - value))) best = target
    }
    return best
  }
}

/** Snaps width and height, each on its own, to the closest target size within `tolerance` world pixels. */
export function snapSize(size: Size, targets: SnapTarget[], tolerance: number): { size: Size; snapped: Snapped } {
  const closest = within(targets, tolerance)
  const w = closest('w', size.w)
  const h = closest('h', size.h)
  return {
    size: { w: w?.w ?? size.w, h: h?.h ?? size.h },
    snapped: { w: w == null ? null : { id: w.id }, h: h == null ? null : { id: h.id } },
  }
}
