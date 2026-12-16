import type { Diagram, Note, NodeType, NoteColor } from '@morgan/protocol'

import { plainTitle } from '../markdown/plain'
import type { Camera, Point, WhiteboardContext } from './types'

/** A type a diagram uses: its name, colour and how many members have it. */
export interface Legend {
  id: string
  name: string
  color: NoteColor
  count: number
}

/** Where a point of the wall is on screen: the corner of a panel that floats over it. */
export function onScreen(at: Point, camera: Camera): { left: number; top: number } {
  return { left: at.x * camera.zoom + camera.x, top: at.y * camera.zoom + camera.y }
}

/** A member is stored relative to its frame; on the wall it is where the frame has it. */
export function onWall(note: Note, diagrams: Diagram[]): Note {
  const frame = note.diagram == null ? undefined : diagrams.find((diagram) => diagram.id === note.diagram)
  return frame == null ? note : { ...note, x: frame.x + note.x, y: frame.y + note.y }
}

/** The stored coordinates of a member: relative to its frame. */
export function inFrame(point: Point, frame: Diagram): Point {
  return { x: point.x - frame.x, y: point.y - frame.y }
}

export const frameOf = (diagrams: Diagram[], id: string | null | undefined): Diagram | undefined =>
  diagrams.find((diagram) => diagram.id === id)

/** The frame under a point of the wall, the top one first. */
export function frameAt(diagrams: Diagram[], point: Point): Diagram | undefined {
  return diagrams.find((frame) => point.x >= frame.x && point.x <= frame.x + frame.w
    && point.y >= frame.y && point.y <= frame.y + frame.h)
}

export function membersOf(notes: Record<string, Note>, diagram: string): Note[] {
  return Object.values(notes).filter((note) => note.diagram === diagram)
}

/** How many members of each node type a diagram has. */
export function usageOf(diagram: Diagram, notes: Record<string, Note>): Record<string, number> {
  const usage: Record<string, number> = {}
  for (const member of membersOf(notes, diagram.id)) {
    if (member.nodeType != null) usage[member.nodeType] = (usage[member.nodeType] ?? 0) + 1
  }
  return usage
}

/** The types a diagram uses, in the order of its notation: the legend in its footer. */
export function legendOf(diagram: Diagram, notes: Record<string, Note>): Legend[] {
  const usage = usageOf(diagram, notes)
  return diagram.notation.nodeTypes
    .filter((type) => (usage[type.id] ?? 0) > 0)
    .map((type) => ({ id: type.id, name: type.name, color: type.color, count: usage[type.id] ?? 0 }))
}

/** The type most members have; the first of the notation among equals; none without members. */
export function mostUsedType(diagram: Diagram, notes: Record<string, Note>): NodeType | undefined {
  const usage = usageOf(diagram, notes)
  let best: NodeType | undefined
  for (const type of diagram.notation.nodeTypes) {
    if ((usage[type.id] ?? 0) > (usage[best?.id ?? ''] ?? 0)) best = type
  }
  return best
}

/** The first line of a member's text, cut for a list. */
export function titleOf(note: Note): string {
  const first = plainTitle(note.text)
  return first.length > 40 ? `${first.slice(0, 39)}…` : first || 'Sem texto'
}

/** The other members a connection can join a member to, top to bottom and left to right. */
export function memberOptions(notes: Record<string, Note>, diagram: string, from: string): Note[] {
  return membersOf(notes, diagram)
    .filter((note) => note.id !== from)
    .toSorted((a, b) => a.y - b.y || a.x - b.x)
}

/** A type's id and name, for the option lists. */
export function typeOptions(diagram: Diagram): { id: string; name: string }[] {
  return diagram.notation.edgeTypes.map((type) => ({ id: type.id, name: type.name }))
}

/** The options the connection panel offers: the members to join to, then the connection types. */
export function optionsOf(ctx: Pick<WhiteboardContext, 'notes' | 'diagrams' | 'connect'>): { id: string; label: string }[] {
  const { connect } = ctx
  if (connect == null) return []
  if (connect.to == null) return memberOptions(ctx.notes, connect.diagram, connect.from).map((note) => ({ id: note.id, label: titleOf(note) }))
  const frame = frameOf(ctx.diagrams, connect.diagram)
  return (frame?.notation.edgeTypes ?? []).map((type) => ({ id: type.id, label: type.name }))
}

/** The text a typed connection shows on its line: the verb, then the label the person wrote. */
export function edgeText(diagram: Diagram | undefined, edgeType: string | null, label: string | null): string {
  const name = diagram?.notation.edgeTypes.find((type) => type.id === edgeType)?.name ?? ''
  return label == null || label === '' ? name : `${name} · ${label}`
}

/** A member as the wall draws it: its type's name and colours, and its own colour if it has one. */
export interface MemberView { name: string; stripe: NoteColor; fill: NoteColor }

export function memberView(note: Note, diagrams: Diagram[]): MemberView | undefined {
  const frame = frameOf(diagrams, note.diagram)
  const type = frame?.notation.nodeTypes.find((item) => item.id === note.nodeType)
  if (type == null) return undefined
  return { name: type.name, stripe: type.color, fill: note.ownColor ?? type.color }
}
