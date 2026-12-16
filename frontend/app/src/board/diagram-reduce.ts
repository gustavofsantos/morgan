import type { Note } from '@morgan/protocol'

import type { Change } from './content'
import { archive, enqueue } from './content'
import { cancelForm } from './diagram-create'
import { releaseFrame } from './diagram-move'
import { frameAt, frameOf, memberOptions, mostUsedType, optionsOf } from './diagram-state'
import { center, noteAt, noteBox, toWorld } from './geometry'
import { editSelected, finishDraft } from './edit'
import { release } from './pointer'
import type { Choosing, Enter, Point, WhiteboardContext } from './types'

type Ctx = WhiteboardContext

/** Moves an index through a list of `size` options, wrapping at both ends. */
export const wrap = (index: number, by: number, size: number) => (size === 0 ? 0 : (((index + by) % size) + size) % size)

/** A new member's draft at `at`: it joins `enter`'s diagram when its text is written. */
function memberDraft(ctx: Ctx, at: Point, enter: Enter): Change {
  return {
    draft: { id: null, text: '', color: ctx.lastColor, x: at.x, y: at.y, enter },
    selected: null,
    choosing: null,
    gesture: null,
  }
}

/**
 * A double click inside a frame: a member of the most used type. A frame with no members has no
 * most used type, so its first member asks which type it takes. Null outside every frame.
 */
export function doubleInFrame(ctx: Ctx, at: Point): Change | null {
  const world = toWorld(ctx.camera, at)
  const frame = frameAt(ctx.diagrams, world)
  if (frame == null) return null
  const done = finishDraft(ctx)
  const type = mostUsedType(frame, { ...ctx.notes, ...done.notes })
  if (type != null) return { ...done, ...memberDraft(ctx, world, { diagram: frame.id, nodeType: type.id }) }
  return { ...done, selected: null, gesture: null, choosing: { kind: 'create', diagram: frame.id, at: world, index: 0 } }
}

/** A loose note let go inside a frame asks which type it takes: "Deixar fora" keeps it loose. */
export function askEnter(ctx: Ctx, id: string): Choosing | null {
  const note = ctx.notes[id]
  if (note == null || note.diagram != null) return null
  const frame = frameAt(ctx.diagrams, center(noteBox(note, ctx.heights)))
  return frame == null ? null : { kind: 'enter', note: id, diagram: frame.id, index: 0 }
}

/** Which type the chooser offers: the notation of the frame it is for. */
function chooserTypes(ctx: Ctx, choosing: Choosing) {
  return frameOf(ctx.diagrams, choosing.diagram)?.notation.nodeTypes ?? []
}

/** The person picks a type: a dropped note joins its frame; a new member is drafted there. */
export function choose(ctx: Ctx, nodeType: string): Change {
  const { choosing } = ctx
  if (choosing == null) return {}
  if (choosing.kind === 'enter') {
    return { choosing: null, ...enqueue(ctx, { op: 'enter', note: choosing.note, diagram: choosing.diagram, nodeType }) }
  }
  return { ...memberDraft(ctx, choosing.at, { diagram: choosing.diagram, nodeType }), choosing: null }
}

/** Escape and the chooser's "Deixar fora": the open panel closes and nothing changes. */
export function escape(ctx: Ctx): Change {
  if (ctx.creating != null) return cancelForm(ctx)
  if (ctx.confirm != null) return { confirm: null }
  if (ctx.connect != null) return { connect: null }
  if (ctx.choosing != null) return { choosing: null }
  if (ctx.notation != null) return { notation: null }
  return {}
}

/** The selected note, when it is a member of a diagram. */
function selectedMember(ctx: Ctx): Note | null {
  if (ctx.selected?.kind !== 'note') return null
  const note = ctx.notes[ctx.selected.id]
  return note != null && note.diagram != null ? note : null
}

/** "Tirar do diagrama": the member becomes a loose note where it stands; nothing is erased. */
export function leave(ctx: Ctx): Change {
  const note = selectedMember(ctx)
  return note == null ? {} : { confirm: null, ...enqueue(ctx, { op: 'leave', note: note.id }) }
}

/** Delete on a member asks first (rule 7). Null when the selection is not a member: the note goes at once. */
export function askRemove(ctx: Ctx): Change | null {
  const note = selectedMember(ctx)
  if (note == null || ctx.draft != null) return null
  return { confirm: note.id, choosing: null, connect: null }
}

/** "Excluir" in the question: the member goes with its connections, and Desfazer takes them back for 8 s. */
export function confirmRemove(ctx: Ctx): Change {
  const note = ctx.confirm == null ? undefined : ctx.notes[ctx.confirm]
  if (note == null) return { confirm: null }
  return { confirm: null, ...archive(ctx, note.address, 'Membro excluído') }
}

/** Starts connecting the selected member, from the keyboard or its bar. */
export function connectStart(ctx: Ctx): Change {
  const note = selectedMember(ctx)
  if (note == null || note.diagram == null) return {}
  return { confirm: null, connect: { diagram: note.diagram, from: note.id, to: null, index: 0 }, choosing: null }
}

/** Enter: "Excluir" when a member's removal is asked; confirms the option the arrows point at in an open panel; on a member it starts a connection. */
export function enter(ctx: Ctx): Change {
  if (ctx.confirm != null) return confirmRemove(ctx)
  if (ctx.connect != null) {
    const option = optionsOf(ctx)[ctx.connect.index]
    return option == null ? {} : pick(ctx, option.id)
  }
  if (ctx.choosing != null) {
    const option = chooserTypes(ctx, ctx.choosing)[ctx.choosing.index]
    return option == null ? {} : choose(ctx, option.id)
  }
  if (selectedMember(ctx) != null) return connectStart(ctx)
  return editSelected(ctx)
}

/** A click on an option: a target, a connection type, or a node type of a chooser. */
export function pick(ctx: Ctx, id: string): Change {
  if (ctx.choosing != null) return choose(ctx, id)
  const { connect } = ctx
  if (connect == null) return {}
  if (connect.to == null) {
    const index = memberOptions(ctx.notes, connect.diagram, connect.from).findIndex((note) => note.id === id)
    return index < 0 ? {} : { connect: { ...connect, to: id, index: 0 } }
  }
  const type = frameOf(ctx.diagrams, connect.diagram)?.notation.edgeTypes.find((edge) => edge.id === id)
  if (type == null) return {}
  return { connect: null, ...enqueue(ctx, { op: 'edge', diagram: connect.diagram, from: connect.from, to: connect.to, edgeType: type.id }) }
}

/** The arrows move through the open panel's options. */
export function arrow(ctx: Ctx, by: number): Change {
  if (ctx.connect != null) {
    const size = optionsOf(ctx).length
    return { connect: { ...ctx.connect, index: wrap(ctx.connect.index, by, size) } }
  }
  if (ctx.choosing != null) {
    const size = chooserTypes(ctx, ctx.choosing).length
    return { choosing: { ...ctx.choosing, index: wrap(ctx.choosing.index, by, size) } }
  }
  return {}
}

/** The notation panel opens for a diagram, or closes. */
export function notation(diagram: string | null): Change {
  return { notation: diagram, choosing: null, connect: null }
}

/** A drag from a member's border onto another member of its diagram asks the connection type. */
function linkMembers(ctx: Ctx, from: string, at: Point): Change | null {
  const source = ctx.notes[from]
  const target = noteAt(Object.values(ctx.notes).filter((note) => note.id !== from), ctx.heights, at)
  if (source?.diagram == null || target == null || target.diagram !== source.diagram) return null
  return { gesture: null, connect: { diagram: source.diagram, from, to: target.id, index: 0 } }
}

/** A release: what a drag from a border or a note let go in a frame means, else the plain release. */
export function releaseDiagram(ctx: Ctx, event: Parameters<typeof release>[1]): Change {
  const { gesture } = ctx
  if (gesture?.kind === 'frame') return releaseFrame(ctx, gesture)
  if (gesture?.kind === 'link') {
    const typed = linkMembers(ctx, gesture.id, toWorld(ctx.camera, event.at))
    if (typed != null) return typed
  }
  const change = release(ctx, event)
  if (gesture?.kind !== 'move' || !gesture.moved) return change
  const choosing = askEnter(ctx, gesture.id)
  return choosing == null ? change : { ...change, choosing }
}

/** Renames a diagram; an empty name keeps the old one. */
export function renameDiagram(ctx: Ctx, diagram: string, title: string): Change {
  const current = frameOf(ctx.diagrams, diagram)
  const next = title.trim()
  if (current == null || next === '' || next === current.title) return {}
  return enqueue(ctx, { op: 'diagram', diagram, patch: { title: next } })
}
