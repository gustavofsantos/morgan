import type { Morgan } from '@morgan/client'
import type { Board, BoardContent, Note, NoteColor, NotePatch } from '@morgan/protocol'

import type { Pending } from './cards'

/** A write waiting its turn. */
export type CardWrite =
  | { op: 'create'; column: string; text: string; color: NoteColor }
  | { op: 'update'; id: string; patch: NotePatch }
  | { op: 'move'; id: string; column: string; index: number }
  | { op: 'archive'; id: string }
  | { op: 'rename'; column: string; name: string }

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
  /** The colour of the next card, the last one chosen. */
  draftColor: NoteColor
  /** A card was saved from the open composer. */
  chained: boolean
  /** The card open as a floating note. */
  open: string | null
  /** The column whose name is being edited. */
  naming: string | null
  /** Depois shows all its cards. */
  unfolded: boolean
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
  | { type: 'save'; text: string; more?: boolean }
  | { type: 'composeColor'; color: NoteColor }
  | { type: 'cancelCompose' }
  | { type: 'openCard'; id: string }
  | { type: 'closeCard'; text: string }
  | { type: 'color'; color: NoteColor }
  | { type: 'moveTo'; id: string; column: string; index: number }
  | { type: 'remove' }
  | { type: 'nameColumn'; column: string }
  | { type: 'rename'; name: string }
  | { type: 'cancelName' }
  | { type: 'toggleLater' }
  | { type: 'drag'; id: string }
  | { type: 'dragOver'; over: Over | null; offset: { x: number; y: number } }
  | { type: 'drop' }
  | { type: 'dragEnd' }
