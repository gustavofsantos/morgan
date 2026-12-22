import type { Arrow, Author, Change, EdgePatch, EdgeType, Line } from '@morgan/protocol'

import { MorganError } from '../client'
import type { Store, Tx } from '../store'
import { type StoredDiagram, type StoredLine, isMember, liveDiagram, liveMembers, liveTyped, typedLines } from './lookup'

/** The most typed connections a diagram holds. */
export const MAX_EDGES = 120
const LABEL_MAX = 40

/** The arguments of a typed connection; `label` `null` or absent means none. */
export interface EdgeInit {
  from: string
  to: string
  type: EdgeType
  arrow?: Arrow | null
  label?: string | null
}

/** A typed connection between two members of one diagram. */
export function createEdge(
  store: Store,
  author: Author,
  args: { diagram: string; from: string; to: string; edge_type: string; arrow?: Arrow | null; label?: string | null },
): { value: Line; change: Change } {
  const frame = liveDiagram(store, args.diagram)
  const line = typedLine(store, frame, {
    from: args.from,
    to: args.to,
    type: findEdgeType(frame, args.edge_type),
    arrow: args.arrow,
    label: args.label,
  })
  const tx = store.begin(author)
  tx.create({ kind: 'line', id: line.id, board: line.boardId }, line)
  return { value: line, change: tx.commit() }
}

/** Changes a typed connection's type, arrow or label; `label: null` removes the label. */
export function updateEdge(store: Store, author: Author, args: { edge: string; patch: EdgePatch }): { value: Line; change: Change } {
  const old = liveTyped(store, args.edge)
  const tx = store.begin(author)
  tx.update<StoredLine>({ kind: 'line', id: old.id, board: old.boardId }, patchedEdge(store, old, args.patch))
  return writtenLine(store, tx, old.id)
}

/** The connection type of a diagram's notation, by id or name. */
export function findEdgeType(frame: StoredDiagram, key: string): EdgeType {
  const found = frame.notation.edgeTypes.find((known) => known.id === key || known.name === key)
  if (found == null) throw new MorganError('invalid', `The diagram has no connection type ${key}`)
  return found
}

/** The connection a plain line between two notes is: an annotation when one end is a member and the other is loose. */
export function plainKind(store: Store, from: string, to: string): Line['edge'] {
  return isMember(store, from) !== isMember(store, to) ? 'annotation' : 'common'
}

/** The label of a connection: trimmed, empty meaning none, at most 40 characters. */
export function cleanLabel(label: string | null | undefined): string | null {
  const trimmed = label?.trim() ?? ''
  if (trimmed === '') return null
  if ([...trimmed].length > LABEL_MAX) throw new MorganError('invalid', `The label is longer than ${LABEL_MAX} characters`)
  return trimmed
}

/** The connection made from `init`, checked against the rules: members at both ends, two of them, the room left. */
export function typedLine(store: Store, frame: StoredDiagram, init: EdgeInit): StoredLine {
  const members = liveMembers(store, frame)
  for (const end of [init.from, init.to]) {
    if (!members.some((member) => member.id === end)) {
      throw new MorganError('invalid', `Note ${end} is not a member of this diagram; only members can be connected`)
    }
  }
  if (init.from === init.to) throw new MorganError('invalid', 'A connection joins two different members')
  const typed = typedLines(store, frame)
  if (typed.length >= MAX_EDGES) {
    throw new MorganError('invalid', `The diagram already has ${MAX_EDGES} connections, the maximum; remove one before adding another`)
  }
  checkNotRepeated(typed, { from: init.from, to: init.to, type: init.type })
  const id = crypto.randomUUID()
  return {
    id, address: `morgan://line/${id}`, boardId: frame.boardId, from: init.from, to: init.to,
    edge: 'typed', diagram: frame.id, edgeType: init.type.id, arrow: init.arrow ?? init.type.arrow,
    label: cleanLabel(init.label), archivedAt: null,
  }
}

/** The patch of a typed connection: the type is checked against the others between the same members. */
export function patchedEdge(store: Store, old: StoredLine, patch: EdgePatch): Partial<StoredLine> {
  const next: Partial<StoredLine> = {}
  if (patch.edgeType != null) {
    const frame = liveDiagram(store, old.diagram ?? '')
    const type = findEdgeType(frame, patch.edgeType)
    checkNotRepeated(typedLines(store, frame), { from: old.from, to: old.to, type, skip: old.id })
    next.edgeType = type.id
  }
  if (patch.arrow != null) next.arrow = patch.arrow
  if (patch.label !== undefined) next.label = cleanLabel(patch.label)
  return next
}

/** Refuses the same type between the same two members, in either direction, but `skip`. */
function checkNotRepeated(typed: StoredLine[], pair: { from: string; to: string; type: EdgeType; skip?: string }): void {
  const { from, to, type, skip } = pair
  const repeated = typed.some((line) => line.id !== skip
    && line.edgeType === type.id
    && ((line.from === from && line.to === to) || (line.from === to && line.to === from)))
  if (repeated) {
    throw new MorganError('invalid', `There is already a “${type.name}” connection between these two members`)
  }
}

function writtenLine(store: Store, tx: Tx, id: string): { value: Line; change: Change } {
  const change = tx.commit()
  return { value: store.get('line', id) as Line, change }
}
