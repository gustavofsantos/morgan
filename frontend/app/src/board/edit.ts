import type { Note, NoteColor, NotePatch } from '@morgan/protocol'

import type { Change } from './content'
import { archive, enqueueAll, patchNote, topZ } from './content'
import { GAP, NEW_NOTE, drawnHeight, freeSpot, toWorld } from './geometry'
import type { Enter, Point, WhiteboardContext, Write } from './types'

type Ctx = WhiteboardContext

let counter = 0
const temporaryId = () => {
  counter += 1
  return `tmp:${counter}`
}

/** A new note, open for writing, not stored until it has text. */
export function startDraft(ctx: Ctx, at: Point): Change {
  return { draft: { id: null, text: '', color: ctx.lastColor, x: at.x, y: at.y }, selected: null }
}

/** Opens the selected note for writing. */
export function editSelected(ctx: Ctx): Change {
  if (ctx.draft != null || ctx.selected?.kind !== 'note') return {}
  const note = ctx.notes[ctx.selected.id]
  if (note == null) return {}
  return { draft: { id: note.id, text: note.text, color: note.color, x: note.x, y: note.y } }
}

export function editNote(ctx: Ctx, id: string): Change {
  return editSelected({ ...ctx, ...finishDraft(ctx), selected: { kind: 'note', id } })
}

/** Ends writing: a new note with text is created, an emptied note is removed, an edited one saved. */
export function finishDraft(ctx: Ctx): Change {
  const { draft } = ctx
  if (draft == null) return {}
  const text = draft.text.trim() === '' ? '' : draft.text
  const done = { draft: null }
  if (draft.id == null) {
    if (text === '') return done
    return { ...done, ...create(ctx, { text, color: draft.color, x: draft.x, y: draft.y, ...NEW_NOTE }, draft.enter) }
  }
  const note = ctx.notes[draft.id]
  if (note == null) return done
  if (text === '') return { ...done, ...archive(ctx, note.address, 'Deleted 1 note') }
  const patch: NotePatch = {}
  if (text !== note.text) patch.text = text
  if (draft.color !== note.color) patch.color = draft.color
  if (Object.keys(patch).length === 0) return { ...done, selected: { kind: 'note', id: note.id } }
  return { ...done, selected: { kind: 'note', id: note.id }, ...patchNote(ctx, note.id, patch) }
}

/** How tall the note being written is drawn now. */
export function draftHeight(ctx: Ctx): number {
  const { draft } = ctx
  if (draft == null) return 0
  const stored = draft.id == null ? undefined : ctx.notes[draft.id]
  return ctx.heights[draft.id ?? ''] ?? drawnHeight({ text: draft.text, w: stored?.w ?? NEW_NOTE.w, h: stored?.h ?? NEW_NOTE.h })
}

/** ⌘↵ while writing: ends this note and opens a new one right below it, in the same colour. */
export function writeBelow(ctx: Ctx): Change {
  const { draft } = ctx
  if (draft == null) return {}
  const tall = draftHeight(ctx)
  const done = finishDraft(ctx)
  return { ...done, ...startDraft({ ...ctx, ...done, lastColor: draft.color }, { x: draft.x, y: draft.y + tall + GAP }) }
}

/** Shows a new note at once under a temporary id and queues its creation; a member also joins its frame. */
function create(ctx: Ctx, fields: Pick<Note, 'text' | 'color' | 'x' | 'y' | 'w' | 'h'>, enters?: Enter): Change {
  const tmp = temporaryId()
  const member = enters == null ? {} : { diagram: enters.diagram, nodeType: enters.nodeType }
  const note: Note = {
    ...fields, id: tmp, address: `morgan://note/${tmp}`, boardId: ctx.boardId, author: { kind: 'person' },
    z: topZ(ctx) + 1, column: null, order: null, originBoardId: null, diagram: null, nodeType: null, ownColor: null, priority: 'normal', createdAt: null, columnAt: null,
    archivedAt: null, addenda: [], ...member,
  }
  const writes: Write[] = [{ op: 'create', tmp, note: fields }]
  if (enters != null) writes.push({ op: 'enter', note: tmp, diagram: enters.diagram, nodeType: enters.nodeType })
  return {
    notes: { ...ctx.notes, [tmp]: note },
    selected: { kind: 'note', id: tmp },
    ...enqueueAll(ctx, writes),
  }
}

export function type(ctx: Ctx, text: string): Change {
  return ctx.draft == null ? {} : { draft: { ...ctx.draft, text } }
}

/** Colours the note being written or the selected one, and makes it the colour of the next. A member's own colour replaces its type's. */
export function color(ctx: Ctx, value: NoteColor): Change {
  if (ctx.draft != null) return { lastColor: value, draft: { ...ctx.draft, color: value } }
  if (ctx.selected?.kind !== 'note') return { lastColor: value }
  const note = ctx.notes[ctx.selected.id]
  if (note == null) return { lastColor: value }
  if (note.diagram != null) return note.ownColor === value ? { lastColor: value } : { lastColor: value, ...patchNote(ctx, note.id, { ownColor: value }) }
  if (note.color === value) return { lastColor: value }
  return { lastColor: value, ...patchNote(ctx, note.id, { color: value }) }
}

export function removeSelected(ctx: Ctx): Change {
  const { selected } = ctx
  if (selected == null || ctx.draft != null) return {}
  if (selected.kind === 'line') return archive(ctx, `morgan://line/${selected.id}`, null)
  const note = ctx.notes[selected.id]
  return note == null ? {} : archive(ctx, note.address, 'Deleted 1 note')
}

function middle(ctx: Ctx): Point {
  return toWorld(ctx.camera, { x: ctx.viewport.w / 2, y: ctx.viewport.h / 2 })
}

/** "+ Note": a new note in the middle of the screen, clear of the others. */
export function addNote(ctx: Ctx): Change {
  const done = finishDraft(ctx)
  const next = { ...ctx, ...done }
  return { ...done, ...startDraft(next, freeSpot(Object.values(next.notes), ctx.heights, middle(ctx))) }
}

export function copy(ctx: Ctx): Change {
  if (ctx.selected?.kind !== 'note') return {}
  const note = ctx.notes[ctx.selected.id]
  return note == null ? {} : { clip: { text: note.text, color: note.color, w: note.w, h: note.h } }
}

/** Plain text pasted on the wall becomes a note; a note copied here keeps its colour and size. */
export function paste(ctx: Ctx, text: string): Change {
  if (text.trim() === '' || ctx.draft != null) return {}
  const ours = ctx.clip?.text === text ? ctx.clip : null
  const spot = freeSpot(Object.values(ctx.notes), ctx.heights, middle(ctx))
  return create(ctx, {
    text, x: spot.x, y: spot.y,
    color: ours?.color ?? ctx.lastColor, w: ours?.w ?? NEW_NOTE.w, h: ours?.h ?? NEW_NOTE.h,
  })
}
