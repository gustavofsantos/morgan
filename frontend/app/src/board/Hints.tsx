import { draftHeight } from './edit'
import type { Camera, Point, WhiteboardContext } from './types'

/** A line of help next to what is happening on the board (V3 6.2–6.3). `at` is in screen pixels. */
export interface Hint { text: string; at: Point; mono?: boolean }

const OFFSET = 12

const toScreen = (camera: Camera, at: Point): Point => ({ x: camera.x + at.x * camera.zoom, y: camera.y + at.y * camera.zoom })

function writing(ctx: WhiteboardContext): Hint | null {
  const { draft } = ctx
  if (draft == null) return null
  const below = toScreen(ctx.camera, { x: draft.x, y: draft.y + draftHeight(ctx) })
  return { text: 'Editing the Markdown source in place · Esc to finish · ⌘↵ new note below', at: { x: below.x, y: below.y + OFFSET } }
}

function resizing(ctx: WhiteboardContext): Hint | null {
  const { gesture } = ctx
  if (gesture?.kind !== 'resize') return null
  const note = ctx.notes[gesture.id]
  if (note == null) return null
  const corner = toScreen(ctx.camera, { x: note.x + note.w, y: note.y + note.h })
  const snapped = gesture.snapped.w != null || gesture.snapped.h != null
  const size = `${Math.round(note.w)} × ${Math.round(note.h)}`
  return { text: snapped ? `${size} · snapped · ⌥ to resize freely` : size, at: { x: corner.x + OFFSET, y: corner.y + OFFSET }, mono: true }
}

function linking(ctx: WhiteboardContext): Hint | null {
  const { gesture } = ctx
  if (gesture?.kind !== 'link') return null
  const at = toScreen(ctx.camera, gesture.to)
  return { text: 'Drop on another note to connect · lines carry no text', at: { x: at.x + OFFSET, y: at.y + OFFSET } }
}

export function hintFor(ctx: WhiteboardContext): Hint | null {
  return writing(ctx) ?? resizing(ctx) ?? linking(ctx)
}

/** A wall with no note, no diagram and no note being written: it shows how to start. */
const isEmpty = (ctx: WhiteboardContext) => Object.keys(ctx.notes).length === 0 && ctx.diagrams.length === 0 && ctx.draft == null

/** The help the board shows now: how to start on an empty wall, or a line next to what is happening. */
export function BoardHint({ ctx }: { ctx: WhiteboardContext }) {
  if (isEmpty(ctx)) return <div className="board-empty">Double-click to add a note · N</div>
  const hint = hintFor(ctx)
  if (hint == null) return null
  return (
    <div className={hint.mono === true ? 'hint mono' : 'hint'} role="status" style={{ left: hint.at.x, top: hint.at.y }}>{hint.text}</div>
  )
}
