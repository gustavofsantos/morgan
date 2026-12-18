import type { Change } from './content'
import { enqueue, patchNote, topZ, visibleNotes } from './content'
import { dragFrame } from './diagram-move'
import { finishDraft, startDraft } from './edit'
import { fitAll, MIN_NOTE, noteAt, noteBox, toWorld, zoomAt } from './geometry'
import { SNAP_PX, snapSize, snapTargets, UNSNAPPED } from './snap'
import type { Gesture, Point, WhiteboardContext, WhiteboardEvent } from './types'

type Ctx = WhiteboardContext
type Of<T extends WhiteboardEvent['type']> = Extract<WhiteboardEvent, { type: T }>

/** A press shorter than this, in screen pixels, is a click and moves nothing. */
const DRAG_START = 3
/** A mouse wheel's notch zooms about 20%; a pinch, sending small steps, zooms smoothly. */
const WHEEL_STEP = 25
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

/** A press on the empty wall ends any writing and starts moving the view. */
export function pressEmpty(ctx: Ctx, event: Of<'pressEmpty'>): Change {
  const done = finishDraft(ctx)
  return { ...done, selected: null, gesture: { kind: 'pan', from: event.at, origin: { x: ctx.camera.x, y: ctx.camera.y } } }
}

export function doubleEmpty(ctx: Ctx, event: Of<'doubleEmpty'>): Change {
  const done = finishDraft(ctx)
  return { ...done, ...startDraft({ ...ctx, ...done }, toWorld(ctx.camera, event.at)), gesture: null }
}

export function pressNote(ctx: Ctx, event: Of<'pressNote'>): Change {
  if (ctx.draft?.id === event.id) return {}
  const note = ctx.notes[event.id]
  if (note == null) return {}
  const done = finishDraft(ctx)
  if (ctx.space) return { ...done, gesture: { kind: 'pan', from: event.at, origin: { x: ctx.camera.x, y: ctx.camera.y } } }
  return {
    ...done,
    selected: { kind: 'note', id: event.id },
    gesture: { kind: 'move', id: event.id, from: event.at, origin: { x: note.x, y: note.y }, moved: false },
  }
}

export function pressResize(ctx: Ctx, event: Of<'pressResize'>): Change {
  const note = ctx.notes[event.id]
  if (note == null) return {}
  const h = ctx.heights[event.id] ?? note.h
  const targets = snapTargets(event.id, visibleNotes(ctx), ctx.heights)
  return {
    selected: { kind: 'note', id: event.id },
    gesture: {
      kind: 'resize', id: event.id, from: event.at, origin: { x: note.x, y: note.y, w: note.w, h }, corner: event.corner ?? 'se', targets, snapped: UNSNAPPED,
    },
  }
}

export function pressHandle(ctx: Ctx, event: Of<'pressHandle'>): Change {
  return { gesture: { kind: 'link', id: event.id, to: toWorld(ctx.camera, event.at) } }
}

function delta(ctx: Ctx, from: Point, at: Point): Point {
  return { x: (at.x - from.x) / ctx.camera.zoom, y: (at.y - from.y) / ctx.camera.zoom }
}

export function move(ctx: Ctx, event: Of<'move'>): Change {
  const pointer = toWorld(ctx.camera, event.at)
  const { gesture } = ctx
  if (gesture == null) return { pointer }
  if (gesture.kind === 'pan') {
    return { camera: { ...ctx.camera, x: gesture.origin.x + event.at.x - gesture.from.x, y: gesture.origin.y + event.at.y - gesture.from.y } }
  }
  if (gesture.kind === 'link') return { pointer, gesture: { ...gesture, to: pointer } }
  if (gesture.kind === 'frame') return dragFrame(ctx, gesture, event.at)
  const note = ctx.notes[gesture.id]
  if (note == null) return { gesture: null }
  const d = delta(ctx, gesture.from, event.at)
  if (gesture.kind === 'resize') return resize(ctx, gesture, { d, free: event.free === true })
  if (!gesture.moved && Math.hypot(event.at.x - gesture.from.x, event.at.y - gesture.from.y) < DRAG_START) return {}
  return {
    notes: { ...ctx.notes, [note.id]: { ...note, x: gesture.origin.x + d.x, y: gesture.origin.y + d.y } },
    gesture: { ...gesture, moved: true },
  }
}

type Resizing = Extract<Gesture, { kind: 'resize' }>

/**
 * Follows the corner, the opposite corner staying put; each side snaps to the size of a note nearby (or
 * of a new note) when it comes within a few screen pixels of it, unless `free`.
 */
function resize(ctx: Ctx, gesture: Resizing, { d, free }: { d: Point; free: boolean }): Change {
  const note = ctx.notes[gesture.id]
  const { origin, corner } = gesture
  const east = corner.endsWith('e') ? 1 : -1
  const south = corner.startsWith('s') ? 1 : -1
  const wanted = { w: Math.max(MIN_NOTE.w, origin.w + east * d.x), h: Math.max(MIN_NOTE.h, origin.h + south * d.y) }
  const { size, snapped } = free ? { size: wanted, snapped: UNSNAPPED } : snapSize(wanted, gesture.targets, SNAP_PX / ctx.camera.zoom)
  const at = { x: east > 0 ? origin.x : origin.x + origin.w - size.w, y: south > 0 ? origin.y : origin.y + origin.h - size.h }
  return {
    notes: { ...ctx.notes, [note.id]: { ...note, ...size, ...at } },
    heights: { ...ctx.heights, [note.id]: size.h },
    gesture: { ...gesture, snapped },
  }
}

export function release(ctx: Ctx, event: Of<'release'>): Change {
  const { gesture } = ctx
  const base = { gesture: null }
  if (gesture == null || gesture.kind === 'pan') return base
  if (gesture.kind === 'link') return { ...base, ...link(ctx, gesture.id, toWorld(ctx.camera, event.at)) }
  const note = ctx.notes[gesture.id]
  if (note == null) return base
  if (gesture.kind === 'resize') {
    const { origin } = gesture
    const same = note.w === origin.w && note.h === origin.h
    if (same) return base
    const moved = note.x === origin.x && note.y === origin.y ? {} : { x: note.x, y: note.y }
    return { ...base, ...patchNote(ctx, note.id, { w: note.w, h: note.h, ...moved }) }
  }
  if (!gesture.moved) return base
  const z = note.z < topZ(ctx) ? { z: topZ(ctx) + 1 } : {}
  return { ...base, ...patchNote(ctx, note.id, { x: note.x, y: note.y, ...z }) }
}

/** Draws a line to the note under the pointer, unless the two are already joined. */
function link(ctx: Ctx, from: string, at: Point): Change {
  const others = Object.values(ctx.notes).filter((note) => note.id !== from)
  const target = noteAt(others, ctx.heights, at)
  if (target == null) return {}
  const joined = ctx.lines.some((line) =>
    (line.from === from && line.to === target.id) || (line.from === target.id && line.to === from))
  if (joined) return {}
  return enqueue(ctx, { op: 'line', from, to: target.id })
}

export function wheel(ctx: Ctx, event: Of<'wheel'>): Change {
  if (event.zoom) return { camera: zoomAt(ctx.camera, event.at, Math.exp(-clamp(event.dy, WHEEL_STEP) * 0.01)) }
  return { camera: { ...ctx.camera, x: ctx.camera.x - event.dx, y: ctx.camera.y - event.dy } }
}

export function zoomBy(ctx: Ctx, by: number): Change {
  const middle = { x: ctx.viewport.w / 2, y: ctx.viewport.h / 2 }
  return { camera: zoomAt(ctx.camera, middle, by) }
}

export function zoomReset(ctx: Ctx): Change {
  return zoomBy(ctx, 1 / ctx.camera.zoom)
}

/** Zooms out (never past 100% in) until every note is on screen. */
export function zoomFit(ctx: Ctx): Change {
  return { camera: fitAll(Object.values(ctx.notes).map((note) => noteBox(note, ctx.heights)), ctx.viewport) }
}
