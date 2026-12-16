import type { BoardContent, Diagram, DiagramPatch, Note, NotePatch } from '@morgan/protocol'

import { frameOf, onWall } from './diagram-state'
import { fit, noteBox, overlaps, visibleRect } from './geometry'
import type { WhiteboardContext, Write } from './types'

type Ctx = WhiteboardContext
export type Change = Partial<Ctx>

export const isTemporary = (id: string) => id.startsWith('tmp:')

/** What the daemon returned, with the edits still on their way laid over it. */
export function withContent(ctx: Ctx, content: BoardContent): Change {
  const diagrams = content.diagrams.map((frame) => placedFrame(ctx, frame))
  const notes: Record<string, Note> = {}
  for (const stored of content.notes) {
    const note = onWall(stored, diagrams)
    if (ctx.pending[note.id] === null) continue
    notes[note.id] = { ...note, ...ctx.pending[note.id] }
  }
  const held = heldNote(ctx)
  if (held != null && notes[held.id] != null) notes[held.id] = held
  for (const note of Object.values(ctx.notes)) {
    if (isTemporary(note.id) && ctx.ids[note.id] == null) notes[note.id] = note
  }
  const placed = ctx.placed ? {} : { camera: fit(content.notes, ctx.viewport), placed: true }
  return { board: content.board, notes, lines: content.lines, diagrams, ...placed }
}

/**
 * A frame the person is dragging, or has moved and not yet saved, stays where they put it over what the
 * daemon last said: its members are drawn from it, so the board does not jump back while the save runs.
 */
function placedFrame(ctx: Ctx, frame: Diagram): Diagram {
  if (ctx.gesture?.kind === 'frame' && ctx.gesture.id === frame.id) return frameOf(ctx.diagrams, frame.id) ?? frame
  let moved: DiagramPatch | undefined
  for (const write of ctx.queue) {
    if (write.op === 'diagram' && write.diagram === frame.id && write.patch.x != null) moved = write.patch
  }
  return moved == null ? frame : { ...frame, x: moved.x ?? frame.x, y: moved.y ?? frame.y }
}

/** The note under the pointer keeps where the hand has it until it is let go. */
function heldNote(ctx: Ctx): Note | null {
  const { gesture } = ctx
  if (gesture?.kind !== 'move' && gesture?.kind !== 'resize') return null
  return ctx.notes[gesture.id] ?? null
}

/** Adds a write to the queue. A write of the person's own clears what Redo could bring back. */
export function enqueue(ctx: Ctx, write: Write): Change {
  const redo = write.op === 'undo' ? ctx.redo : []
  return { queue: [...ctx.queue, write], redo }
}

/** Queues several writes at once, in order. */
export function enqueueAll(ctx: Ctx, writes: Write[]): Change {
  return { queue: [...ctx.queue, ...writes], redo: writes.every((write) => write.op === 'undo') ? ctx.redo : [] }
}

/** A member's place is stored relative to its frame; the wall shows it where the frame has it. */
function stored(ctx: Ctx, note: Note, patch: NotePatch): NotePatch {
  const frame = note.diagram == null || isTemporary(note.id) ? undefined : frameOf(ctx.diagrams, note.diagram)
  if (frame == null) return patch
  return {
    ...patch,
    ...(patch.x == null ? {} : { x: patch.x - frame.x }),
    ...(patch.y == null ? {} : { y: patch.y - frame.y }),
  }
}

/** Changes a note on screen now and queues the write. */
export function patchNote(ctx: Ctx, id: string, patch: NotePatch): Change {
  const note = ctx.notes[id]
  if (note == null) return {}
  const next = { ...note, ...patch }
  const notes = { ...ctx.notes, [id]: next }
  const [first] = ctx.queue
  const inFlight = first?.op === 'create' && first.tmp === id
  if (isTemporary(id) && !inFlight) return { notes, queue: ctx.queue.map((write) => updateCreate(write, id, patch)) }
  return {
    notes,
    pending: { ...ctx.pending, [id]: { ...ctx.pending[id], ...patch } },
    ...enqueue(ctx, { op: 'update', id, patch: stored(ctx, note, patch) }),
  }
}

/** A note not created yet takes later edits into the creation itself. */
function updateCreate(write: Write, id: string, patch: NotePatch): Write {
  if (write.op !== 'create' || write.tmp !== id) return write
  const { z: _z, ...fields } = patch
  return { ...write, note: { ...write.note, ...fields } }
}

/** Hides a note or line now and queues its archiving. */
export function archive(ctx: Ctx, uri: string, notice: string | null): Change {
  const [, kind, id] = /^morgan:\/\/(\w+)\/(.+)$/.exec(uri) ?? []
  const lines = ctx.lines.filter((line) => line.id !== id && line.from !== id && line.to !== id)
  const write: Write = { op: 'archive', uri, notice }
  if (kind !== 'note') return { lines, selected: null, ...enqueue(ctx, write) }
  const { [id]: _gone, ...notes } = ctx.notes
  return { notes, lines, selected: null, pending: { ...ctx.pending, [id]: null }, ...enqueue(ctx, write) }
}

export function topZ(ctx: Ctx): number {
  return Object.values(ctx.notes).reduce((max, note) => Math.max(max, note.z), 0)
}

/** The notes worth drawing: those near the screen, bottom first. */
export function visibleNotes(ctx: Pick<Ctx, 'notes' | 'heights' | 'camera' | 'viewport'>): Note[] {
  const rect = visibleRect(ctx.camera, ctx.viewport)
  return Object.values(ctx.notes)
    .filter((note) => overlaps(noteBox(note, ctx.heights), rect))
    .toSorted((a, b) => a.z - b.z)
}
