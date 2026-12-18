import type { Morgan } from '@morgan/client'
import type { Board, BoardContent, ColumnPatch, Note, NotePatch, Priority } from '@morgan/protocol'

import type { Pending } from './cards'

/** A write waiting its turn. */
export type CardWrite =
  | { op: 'create'; column: string; text: string; priority: Priority }
  | { op: 'update'; id: string; patch: NotePatch }
  | { op: 'move'; id: string; column: string; index: number }
  | { op: 'archive'; id: string }
  | { op: 'addColumn'; name: string }
  | { op: 'updateColumn'; column: string; patch: ColumnPatch }
  | { op: 'moveColumn'; column: string; index: number }
  | { op: 'removeColumn'; column: string; to: string | null; moved: string[] }

/** A place in a column: before or after the card under the pointer, or the column's end when `card` is null. */
export interface Over { column: string; card: string | null; after: boolean }

export interface TaskboardContext {
  morgan: Morgan
  boardId: string
  board: Board | null
  notes: Record<string, Note>
  pending: Pending
  /** The column whose composer is open. */
  composing: string | null
  /** The priority of the next card, the last one chosen. */
  draftPriority: Priority
  /** A card was saved from the open composer. */
  chained: boolean
  /** The card open in the sheet. */
  open: string | null
  /** The column whose name is being edited. */
  naming: string | null
  /** The column whose card limit is being edited. */
  limiting: string | null
  /** The field for a new column is open. */
  adding: boolean
  /** The column the delete dialog asks about. */
  removing: string | null
  /** Only the important cards show. */
  importantOnly: boolean
  /** The card being dragged. */
  dragging: string | null
  /** Where the dragged card would land if let go now; null over no column. */
  over: Over | null
  /** How far the dragged card has travelled from where it was pressed. */
  offset: { x: number; y: number }
  queue: CardWrite[]
  /** A card to open once the content has it, from a search. */
  focus: string | null
}

export type TaskboardEvent =
  | { type: 'content'; content: BoardContent }
  | { type: 'compose'; column?: string }
  | { type: 'newCardKey' }
  | { type: 'save'; text: string; more?: boolean }
  | { type: 'composePriority'; priority: Priority }
  | { type: 'cancelCompose' }
  | { type: 'openCard'; id: string }
  | { type: 'closeCard'; text: string }
  | { type: 'priority'; id?: string; priority: Priority }
  | { type: 'moveTo'; id: string; column: string; index: number }
  | { type: 'remove' }
  | { type: 'nameColumn'; column: string }
  | { type: 'rename'; name: string }
  | { type: 'cancelName' }
  | { type: 'patchColumn'; column: string; patch: ColumnPatch }
  | { type: 'limitColumn'; column: string }
  | { type: 'limit'; limit: number | null }
  | { type: 'shiftColumn'; column: string; by: number }
  | { type: 'addingColumn' }
  | { type: 'addColumn'; name: string }
  | { type: 'askRemoveColumn'; column: string }
  | { type: 'removeColumn'; to: string | null }
  | { type: 'cancelColumn' }
  | { type: 'toggleImportant' }
  | { type: 'drag'; id: string }
  | { type: 'dragOver'; over: Over | null; offset: { x: number; y: number } }
  | { type: 'drop' }
  | { type: 'dragEnd' }
