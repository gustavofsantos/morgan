import type { Morgan } from '@morgan/client'
import type {
  Board, BoardContent, Diagram, DiagramPatch, Line, Note, NoteColor, NoteInit, NotePatch, NotationChange,
} from '@morgan/protocol'

import type { SnapTarget, Snapped } from './snap'

/** The corner of a note a resize drags: north-west, north-east, south-west or south-east. */
export type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** Screen = world × zoom + (x, y). */
export interface Camera { x: number; y: number; zoom: number }

export interface Size { w: number; h: number }

export interface Point { x: number; y: number }

/** The note being written: an existing one by id, or a new one (`id` null) not stored until it has text. */
export interface Draft { id: string | null; text: string; color: NoteColor; x: number; y: number; enter?: Enter }

/** A loose note that joins a diagram as a member of a node type. */
export interface Enter { diagram: string; nodeType: string }

/**
 * A question put to the person in a floating panel: which type a note takes when dropped in a
 * frame (`enter`), or which type a new member gets when the frame had none (`create`, at `at`).
 */
export type Choosing =
  | { kind: 'enter'; note: string; diagram: string; index: number }
  | { kind: 'create'; diagram: string; at: Point; index: number }

/** The new diagram's form: its name, purpose and the template its notation is copied from (the ids of `TEMPLATES`). */
export interface Creating { title: string; purpose: string; template: string }

/** Connecting a member: first its target (`to` null), then the connection type. `index` is the option the arrows point at. */
export interface Connect { diagram: string; from: string; to: string | null; index: number }

export type Selection = { kind: 'note' | 'line'; id: string } | null

/** What the pointer is doing between press and release, in screen pixels where it says so. */
export type Gesture =
  | { kind: 'move'; id: string; from: Point; origin: Point; moved: boolean }
  /** `targets`: the sizes it can snap to, nearest first; `snapped`: what each side snapped to now. */
  | { kind: 'resize'; id: string; from: Point; origin: Size & Point; corner: Corner; targets: SnapTarget[]; snapped: Snapped }
  | { kind: 'pan'; from: Point; origin: Point }
  | { kind: 'link'; id: string; to: Point }
  /** A frame dragged by its header: `origin` is where the frame stood when the press began. */
  | { kind: 'frame'; id: string; from: Point; origin: Point; moved: boolean }
  | null

/** A write waiting its turn. Ids may still be temporary (`tmp:`) until their note is created. */
export type Write =
  | { op: 'create'; tmp: string; note: NoteInit }
  | { op: 'update'; id: string; patch: NotePatch }
  | { op: 'line'; from: string; to: string }
  | { op: 'archive'; uri: string; notice: string | null }
  | { op: 'undo'; from: 'undo' | 'redo' }
  | { op: 'leave'; note: string }
  | { op: 'enter'; note: string; diagram: string; nodeType: string }
  | { op: 'edge'; diagram: string; from: string; to: string; edgeType: string }
  | { op: 'notation'; diagram: string; change: NotationChange }
  | { op: 'diagram'; diagram: string; patch: DiagramPatch }
  | { op: 'newDiagram'; board: string; title: string; purpose: string; template: string; x: number; y: number }

/** Text copied from a note, with the look to paste it back with. */
export interface Clip { text: string; color: NoteColor; w: number; h: number }

export interface WhiteboardContext {
  morgan: Morgan
  boardId: string
  board: Board | null
  notes: Record<string, Note>
  lines: Line[]
  /** Edits sent but not yet confirmed, laid over what the daemon returns; null hides a removed note. */
  pending: Record<string, Partial<Note> | null>
  /** The diagrams of this board: frames with their notation. */
  diagrams: Diagram[]
  choosing: Choosing | null
  connect: Connect | null
  /** The diagram whose notation panel is open. */
  notation: string | null
  /** The form for a new diagram, open until it is created or cancelled. */
  creating: Creating | null
  /** A member asked to be deleted: "Delete this member and its connections?" stays open until it is answered. */
  confirm: string | null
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
  | { type: 'pressResize'; id: string; at: Point; corner?: Corner }
  | { type: 'pressHandle'; id: string; at: Point }
  | { type: 'pressLine'; id: string }
  /** A press on a frame's header: it moves the frame, with its members. */
  | { type: 'pressFrame'; id: string; at: Point }
  /** `free`: a modifier (Alt/Option) is held, so a resize does not snap. */
  | { type: 'move'; at: Point; free?: boolean }
  | { type: 'release'; at: Point }
  | { type: 'wheel'; at: Point; dx: number; dy: number; zoom: boolean }
  | { type: 'type'; text: string }
  | { type: 'color'; color: NoteColor }
  | { type: 'finish' }
  | { type: 'edit' }
  | { type: 'remove' }
  /** "Delete" in the question about a member. */
  | { type: 'confirmRemove' }
  | { type: 'addNote' }
  | { type: 'copy' }
  | { type: 'paste'; text: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'zoom'; by: number }
  | { type: 'zoomReset' }
  | { type: 'fit' }
  | { type: 'below' }
  | { type: 'space'; down: boolean }
  | { type: 'flush' }
  | { type: 'choose'; nodeType: string }
  | { type: 'leave' }
  | { type: 'connect' }
  /** A target or a connection type, picked by id (a click, or the option the arrows point at). */
  | { type: 'pick'; id: string }
  | { type: 'enter' }
  | { type: 'arrow'; by: number }
  | { type: 'escape' }
  | { type: 'notation'; diagram: string | null }
  | { type: 'notationChange'; diagram: string; change: NotationChange }
  | { type: 'renameDiagram'; diagram: string; title: string }
  /** "+ Diagram": opens the form for a new diagram. */
  | { type: 'startDiagram' }
  | { type: 'editDiagramForm'; patch: Partial<Creating> }
  /** "Create diagram". `covered`: the screen pixels on the left of the board that the open menu hides. */
  | { type: 'createDiagram'; covered?: number }
  | { type: 'cancelDiagram' }
  /** A change made elsewhere on this board (an addendum) that ⌘Z takes back too. */
  | { type: 'remember'; change: string }
