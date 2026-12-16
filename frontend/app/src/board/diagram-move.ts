import type { Change } from './content'
import { enqueue } from './content'
import { frameOf } from './diagram-state'
import { finishDraft } from './edit'
import type { Gesture, Point, WhiteboardContext } from './types'

type Ctx = WhiteboardContext
type FrameGesture = Extract<Gesture, { kind: 'frame' }>

/** A press shorter than this, in screen pixels, is a click and moves nothing (as for a note). */
const DRAG_START = 3

/** A press on a frame's header: the frame moves with its members, which sit relative to it. */
export function pressFrame(ctx: Ctx, id: string, at: Point): Change {
  const frame = frameOf(ctx.diagrams, id)
  if (frame == null) return {}
  if (ctx.space) return { gesture: { kind: 'pan', from: at, origin: { x: ctx.camera.x, y: ctx.camera.y } } }
  return {
    ...finishDraft(ctx),
    selected: null,
    gesture: { kind: 'frame', id, from: at, origin: { x: frame.x, y: frame.y }, moved: false },
  }
}

/**
 * Follows the pointer: the frame goes where the press put it, and each member goes the same way, so
 * their places relative to the frame stay as they were. Nothing is written until the press is let go.
 */
export function dragFrame(ctx: Ctx, gesture: FrameGesture, at: Point): Change {
  const frame = frameOf(ctx.diagrams, gesture.id)
  if (frame == null) return { gesture: null }
  const travelled = Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y)
  if (!gesture.moved && travelled < DRAG_START) return {}
  const dx = (at.x - gesture.from.x) / ctx.camera.zoom
  const dy = (at.y - gesture.from.y) / ctx.camera.zoom
  const next = { x: gesture.origin.x + dx, y: gesture.origin.y + dy }
  const shift = { x: next.x - frame.x, y: next.y - frame.y }
  const notes = Object.fromEntries(Object.entries(ctx.notes).map(([id, note]) => [
    id, note.diagram === frame.id ? { ...note, x: note.x + shift.x, y: note.y + shift.y } : note,
  ]))
  return {
    notes,
    diagrams: ctx.diagrams.map((item) => (item.id === frame.id ? { ...item, ...next } : item)),
    gesture: { ...gesture, moved: true },
  }
}

/** Letting go saves the frame's place, once, as one change (Undo takes it back). A click saves nothing. */
export function releaseFrame(ctx: Ctx, gesture: FrameGesture): Change {
  const frame = frameOf(ctx.diagrams, gesture.id)
  if (!gesture.moved || frame == null) return { gesture: null }
  return { gesture: null, ...enqueue(ctx, { op: 'diagram', diagram: frame.id, patch: { x: frame.x, y: frame.y } }) }
}
