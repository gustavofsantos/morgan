import type { Change } from './content'
import { enqueue, withContent } from './content'
import { addNote, color, copy, editNote, editSelected, finishDraft, paste, removeSelected, type } from './edit'
import {
  doubleEmpty, move, pressEmpty, pressHandle, pressNote, pressResize, wheel, zoomBy, zoomReset,
} from './pointer'
import { arrive } from './focus'
import {
  arrow, askRemove, choose, confirmRemove, connectStart, doubleInFrame, enter, escape, leave, notation, pick,
  releaseDiagram, renameDiagram,
} from './diagram-reduce'
import type { WhiteboardContext, WhiteboardEvent } from './types'
import { undo } from './writes'

type Ctx = WhiteboardContext
type Table = { [K in WhiteboardEvent['type']]?: (ctx: Ctx, event: Extract<WhiteboardEvent, { type: K }>) => Change }

/** A press on the wall or a note answers the question about a member's removal by dropping it. */
const unasked = (ctx: Ctx, change: Change): Change => (ctx.confirm == null ? change : { ...change, confirm: null })

/** What each event does to the board, as pure functions of the context. */
const table: Table = {
  content: (ctx, event) => {
    const next = { ...ctx, ...withContent(ctx, event.content) }
    return { ...next, ...arrive(next, ctx.focus) }
  },
  resized: (_, event) => ({ viewport: event.size }),
  measured: (ctx, event) => ({ heights: { ...ctx.heights, ...event.heights } }),
  pressEmpty: (ctx, event) => unasked(ctx, pressEmpty(ctx, event)),
  doubleEmpty: (ctx, event) => doubleInFrame(ctx, event.at) ?? doubleEmpty(ctx, event),
  pressNote: (ctx, event) => unasked(ctx, pressNote(ctx, event)),
  doubleNote: (ctx, event) => unasked(ctx, editNote(ctx, event.id)),
  pressResize,
  pressHandle,
  pressLine: (ctx, event) => unasked(ctx, { ...finishDraft(ctx), selected: { kind: 'line', id: event.id } }),
  move,
  release: releaseDiagram,
  wheel,
  zoom: (ctx, event) => zoomBy(ctx, event.by),
  zoomReset,
  space: (_, event) => ({ space: event.down }),
  type: (ctx, event) => type(ctx, event.text),
  color: (ctx, event) => color(ctx, event.color),
  finish: finishDraft,
  edit: editSelected,
  enter,
  choose: (ctx, event) => choose(ctx, event.nodeType),
  leave,
  connect: connectStart,
  pick: (ctx, event) => pick(ctx, event.id),
  arrow: (ctx, event) => arrow(ctx, event.by),
  escape,
  notation: (_, event) => notation(event.diagram),
  notationChange: (ctx, event) => enqueue(ctx, { op: 'notation', diagram: event.diagram, change: event.change }),
  renameDiagram: (ctx, event) => renameDiagram(ctx, event.diagram, event.title),
  remove: (ctx) => askRemove(ctx) ?? removeSelected(ctx),
  confirmRemove,
  addNote,
  copy,
  paste: (ctx, event) => paste(ctx, event.text),
  undo: (ctx) => undo(ctx, 'undo'),
  redo: (ctx) => undo(ctx, 'redo'),
  remember: (ctx, event) => ({ undo: [...ctx.undo, event.change], redo: [] }),
}

export function reduce(ctx: Ctx, event: WhiteboardEvent): Change {
  const reducer = table[event.type] as ((ctx: Ctx, event: WhiteboardEvent) => Change) | undefined
  return reducer == null ? {} : reducer(ctx, event)
}
