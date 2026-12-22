import type { Author, Change, MemberInit, Note } from '@morgan/protocol'

import { MorganError } from '../client'
import { checkPosition, checkText, defaultColor } from '../rules'
import type { Store, Tx } from '../store'
import { FRAME_MIN_H, MEMBER_H, MEMBER_W, type Rect, fit, freePlace } from './frame'
import {
  type StoredDiagram, type StoredLine, type StoredNote, type Writes, isMember, liveDiagram, liveLines, liveMembers,
} from './lookup'

/** The most members a diagram holds. */
export const MAX_MEMBERS = 60

/** A member, at the place of its init; without one, beside `near` or at the centre of the frame. */
export function createMember(store: Store, author: Author, args: { diagram: string; member: MemberInit }) {
  const frame = liveDiagram(store, args.diagram)
  const members = liveMembers(store, frame)
  const tx = store.begin(author)
  const w: Writes = { store, tx }
  const note = addMember(w, { frame, members, init: args.member, author })
  fitFrame(w, frame.id)
  return written(store, tx, note.id)
}

/** A loose note joins a diagram as a member of `node_type`, and keeps its place in the frame. */
export function enterDiagram(store: Store, author: Author, args: { note: string; diagram: string; node_type: string }) {
  const frame = liveDiagram(store, args.diagram)
  const old = store.live('note', args.note, 'Note') as StoredNote
  if (old.diagram != null) throw new MorganError('invalid', 'The note is already a member of a diagram; remove it from there first')
  if (old.boardId !== frame.boardId) throw new MorganError('invalid', 'The note is on another board')
  checkNodeType(frame, args.node_type)
  checkRoom(liveMembers(store, frame))
  const tx = store.begin(author)
  const w: Writes = { store, tx }
  tx.update<StoredNote>({ kind: 'note', id: old.id, board: old.boardId }, {
    diagram: frame.id,
    nodeType: args.node_type,
    ownColor: null,
    w: MEMBER_W,
    h: MEMBER_H,
    x: old.x - frame.x,
    y: old.y - frame.y,
  })
  retypeLines(w, old.boardId, old.id)
  fitFrame(w, frame.id)
  return written(store, tx, old.id)
}

/** A member becomes a loose note where it stands; its typed connections become common lines. */
export function leaveDiagram(store: Store, author: Author, args: { note: string }) {
  const old = store.live('note', args.note, 'Note') as StoredNote
  if (old.diagram == null) throw new MorganError('invalid', 'The note is not a member of any diagram')
  const frame = liveDiagram(store, old.diagram)
  const tx = store.begin(author)
  leave({ store, tx }, old, frame)
  return written(store, tx, old.id)
}

/** Puts the new member in its diagram: it is a note with its type, at a free place. */
export function addMember(
  w: Writes,
  at: { frame: StoredDiagram; members: StoredNote[]; init: MemberInit; author: Author },
): StoredNote {
  const { frame, members, init, author } = at
  checkText(init.text)
  checkNodeType(frame, init.nodeType)
  checkRoom(members)
  const start = placement(frame, members, init)
  const place = freePlace(start, members.map(rectOf))
  const id = crypto.randomUUID()
  const top = members.reduce((max, member) => Math.max(max, member.z), 0)
  const note: StoredNote = {
    id, address: `morgan://note/${id}`, boardId: frame.boardId, text: init.text,
    color: defaultColor(author), author, x: place.x, y: place.y, w: MEMBER_W, h: MEMBER_H, z: top + 1,
    column: null, order: null, originBoardId: null,
    diagram: frame.id, nodeType: init.nodeType, ownColor: init.ownColor ?? null, archivedAt: null,
    priority: 'normal', createdAt: w.store.now(), columnAt: null,
  }
  w.tx.create({ kind: 'note', id, board: frame.boardId }, note)
  return note
}

/** Takes a member out of its frame: the note becomes loose where it stands, and its lines retype. */
export function leave(w: Writes, member: StoredNote, frame: StoredDiagram): void {
  w.tx.update<StoredNote>({ kind: 'note', id: member.id, board: member.boardId }, {
    diagram: null,
    nodeType: null,
    ownColor: null,
    x: frame.x + member.x,
    y: frame.y + member.y,
  })
  retypeLines(w, member.boardId, member.id)
}

/**
 * Puts the lines that touch `note` in order after its membership changed. A typed connection becomes a
 * common line; an annotation stays one only while it still links a member to a loose note.
 */
export function retypeLines(w: Writes, board: string, note: string): void {
  for (const line of liveLines(w.store, board)) {
    if (line.from !== note && line.to !== note) continue
    const patch = retyped(w.store, line)
    if (Object.keys(patch).length > 0) w.tx.update<StoredLine>({ kind: 'line', id: line.id, board }, patch)
  }
}

function retyped(store: Store, line: StoredLine): Partial<StoredLine> {
  if (line.edge === 'typed') return { edge: 'common', diagram: null, edgeType: null, arrow: null, label: null }
  const linked = isMember(store, line.from) === isMember(store, line.to)
  return line.edge === 'annotation' && linked ? { edge: 'common' } : {}
}

/** Grows the frame so every member keeps its margin, and moves the members with it. */
export function fitFrame(w: Writes, diagram: string): void {
  const frame = liveDiagram(w.store, diagram)
  const members = liveMembers(w.store, frame)
  const grown = fit(frame.w, frame.h, members.map(rectOf))
  if (grown == null) return
  if (grown.dx === 0 && grown.dy === 0 && grown.w === frame.w && grown.h === frame.h) return
  w.tx.update<StoredDiagram>({ kind: 'diagram', id: frame.id, board: frame.boardId }, {
    x: frame.x - grown.dx,
    y: frame.y - grown.dy,
    w: grown.w,
    h: Math.max(grown.h, FRAME_MIN_H),
  })
  for (const member of members) {
    w.tx.update<StoredNote>({ kind: 'note', id: member.id, board: member.boardId }, {
      x: member.x + grown.dx,
      y: member.y + grown.dy,
    })
  }
}

/** Refuses a type the diagram's notation does not have. */
export function checkNodeType(frame: StoredDiagram, nodeType: string): void {
  if (!frame.notation.nodeTypes.some((known) => known.id === nodeType)) {
    throw new MorganError('invalid', `The diagram has no type ${nodeType}`)
  }
}

/** The room a diagram has for one more member. */
export function checkRoom(members: StoredNote[]): void {
  if (members.length >= MAX_MEMBERS) {
    throw new MorganError('invalid', `The diagram already has ${MAX_MEMBERS} members, the maximum; remove one before adding another`)
  }
}

function placement(frame: StoredDiagram, members: StoredNote[], init: MemberInit): { x: number; y: number } {
  if (init.x != null && init.y != null) return { x: checkPosition(init.x), y: checkPosition(init.y) }
  if (init.near == null) return { x: (frame.w - MEMBER_W) / 2, y: (frame.h - MEMBER_H) / 2 }
  const anchor = members.find((member) => member.id === init.near)
  if (anchor == null) {
    throw new MorganError('invalid', 'The member to place the new one near is not in this diagram')
  }
  return { x: anchor.x, y: anchor.y }
}

function rectOf(note: StoredNote): Rect {
  return { x: note.x, y: note.y, w: note.w, h: note.h }
}

/** Commits the change and gives back the note as it stands after it. */
function written(store: Store, tx: Tx, id: string): { value: Note; change: Change } {
  const change = tx.commit()
  return { value: store.get('note', id) as Note, change }
}
