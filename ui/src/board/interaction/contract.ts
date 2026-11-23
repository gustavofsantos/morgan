// The tool contract (#152). Every board tool is an XState machine that takes these events, so the
// router (router.ts) drives Pointer, Hand, placement and Connection the same way, and a feature adds a
// tool rather than gesture code. The router does the DOM work (hit-testing, pointer capture); tools
// only see points, hits and modifier keys, so each one is tested without the DOM.
import type { Hit } from '../render/hit'
import type { Point } from './transform'

/** Modifier keys held during the event. */
export type Keys = { shift: boolean; alt: boolean }

/** A pointer position in screen pixels (relative to the board) and in board units. */
export type ToolPoint = { screen: Point; world: Point }

export type ToolEvent =
  | { type: 'tool.down'; at: ToolPoint; hit: Hit; keys: Keys }
  | { type: 'tool.move'; at: ToolPoint; keys: Keys }
  /** `hit` is what is under the pointer on release (a connection's drop target). */
  | { type: 'tool.up'; at: ToolPoint; hit: Hit; keys: Keys }
  | { type: 'tool.key'; key: string; keys: Keys }
  | { type: 'tool.cancel' }

export const NO_KEYS: Keys = { shift: false, alt: false }

/** Screen pixels a press may wander and still count as a click. */
export const CLICK_SLOP = 3

export function movedPast(from: Point, to: Point, distance: number): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= distance
}
