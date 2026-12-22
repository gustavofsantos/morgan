import type { Diagram, Line, Note } from '@morgan/protocol'

import { MorganError } from '../client'
import type { Store, Stored, Tx } from '../store'

export type StoredDiagram = Diagram & Stored
export type StoredNote = Omit<Note, 'addenda'> & Stored
export type StoredLine = Line & Stored

/** What a diagram write uses: the store to read and the change it writes into. */
export interface Writes {
  store: Store
  tx: Tx
}

/** A live diagram, by id. */
export function liveDiagram(store: Store, id: string): StoredDiagram {
  const record = store.get('diagram', id) as StoredDiagram | undefined
  if (record == null || record.archivedAt != null) throw new MorganError('not_found', `Diagram ${id} does not exist`)
  return record
}

/** The live members of a diagram, oldest first. */
export function liveMembers(store: Store, diagram: StoredDiagram): StoredNote[] {
  return store.all<StoredNote>('note', diagram.boardId)
    .filter((note) => note.diagram === diagram.id && note.archivedAt == null)
}

/** The live lines of a board. */
export function liveLines(store: Store, board: string): StoredLine[] {
  return store.all<StoredLine>('line', board).filter((line) => line.archivedAt == null)
}

/** The typed connections of a diagram. */
export function typedLines(store: Store, diagram: StoredDiagram): StoredLine[] {
  return liveLines(store, diagram.boardId)
    .filter((line) => line.edge === 'typed' && line.diagram === diagram.id)
}

/** Whether a note is a live member of a diagram. */
export function isMember(store: Store, id: string): boolean {
  const note = store.get('note', id) as StoredNote | undefined
  return note != null && note.archivedAt == null && note.diagram != null
}

/** A live typed connection, by id: a line of kind common or annotation has no type to change. */
export function liveTyped(store: Store, id: string): StoredLine {
  const line = store.live('line', id, 'Line') as StoredLine
  if (line.edge !== 'typed') {
    throw new MorganError('invalid', 'Only a typed connection has a type, an arrow and a label')
  }
  return line
}
