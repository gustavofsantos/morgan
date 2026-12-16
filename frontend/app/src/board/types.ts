import type { Morgan } from '@morgan/client'
import type { Board, BoardContent, Line, Note, NoteColor, NoteInit, NotePatch } from '@morgan/protocol'

import type { SnapTarget, Snapped } from './snap'

/** Screen = world × zoom + (x, y). */
export interface Camera { x: number; y: number; zoom: number }

export interface Size { w: number; h: number }

export interface Point { x: number; y: number }

/** The note being written: an existing one by id, or a new one (`id` null) not stored until it has text. */
export interface Draft { id: string | null; text: string; color: NoteColor; x: number; y: number }

export type Selection = { kind: 'note' | 'line'; id: string } | null

/** What the pointer is doing between press and release, in screen pixels where it says so. */
export type Gesture =
  | { kind: 'move'; id: string; from: Point; origin: Point; moved: boolean }
  /** `targets`: the sizes it can snap to, nearest first; `snapped`: what each side snapped to now. */
  | { kind: 'resize'; id: string; from: Point; origin: Size; targets: SnapTarget[]; snapped: Snapped }
  | { kind: 'pan'; from: Point; origin: Point }
  | { kind: 'link'; id: string; to: Point }
  | null

/** A write waiting its turn. Ids may still be temporary (`tmp:`) until their note is created. */
export type Write =
  | { op: 'create'; tmp: string; note: NoteInit }
  | { op: 'update'; id: string; patch: NotePatch }
  | { op: 'line'; from: string; to: string }
  | { op: 'archive'; uri: string; notice: string | null }
  | { op: 'undo'; from: 'undo' | 'redo' }

/** Text copied from a note, with the look to paste it back with. */
export interface Clip { text: string; color: NoteColor; w: number; h: number }

export interface WhiteboardContext {
  morgan: Morgan
  boardId: string
  board: Board | null
  notes: Record<string, Note>
  lines: Line[]
  /** Edits sent but not yet confirmed, laid over what the daemon returns; null hides a removed note. */
  pending: Record<string, NotePatch | null>
  camera: Camera
  /** False until the first content, so a board opens centred on its notes. */
  placed: boolean
  viewport: Size
  heights: Record<string, number>
  selected: Selection
  draft: Draft | null
  lastColor: NoteColor
  gesture: Gesture
  space: boolean
  pointer: Point
  undo: string[]
  redo: string[]
  queue: Write[]
  ids: Record<string, string>
  clip: Clip | null
  /** A note to go to once the board's content has it, from a search. */
  focus: string | null
  /** The note that pulses for 2 s after a search took the camera to it. */
  pulse: string | null
}

export type WhiteboardEvent =
  | { type: 'content'; content: BoardContent }
  | { type: 'resized'; size: Size }
  | { type: 'measured'; heights: Record<string, number> }
  | { type: 'pressEmpty'; at: Point; button: number }
  | { type: 'doubleEmpty'; at: Point }
  | { type: 'pressNote'; id: string; at: Point }
  | { type: 'doubleNote'; id: string }
  | { type: 'pressResize'; id: string; at: Point }
  | { type: 'pressHandle'; id: string; at: Point }
  | { type: 'pressLine'; id: string }
  /** `free`: a modifier (Alt/Option) is held, so a resize does not snap. */
  | { type: 'move'; at: Point; free?: boolean }
  | { type: 'release'; at: Point }
  | { type: 'wheel'; at: Point; dx: number; dy: number; zoom: boolean }
  | { type: 'type'; text: string }
  | { type: 'color'; color: NoteColor }
  | { type: 'finish' }
  | { type: 'edit' }
  | { type: 'remove' }
  | { type: 'addNote' }
  | { type: 'copy' }
  | { type: 'paste'; text: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'zoom'; by: number }
  | { type: 'zoomReset' }
  | { type: 'space'; down: boolean }
  | { type: 'flush' }
  /** A change made elsewhere on this board (an addendum) that ⌘Z takes back too. */
  | { type: 'remember'; change: string }
