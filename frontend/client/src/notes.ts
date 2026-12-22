import type { Author, Board, Diagram, Item, Line, Note, NoteInit, NotePatch, Task } from '@morgan/protocol'

import { withAddenda } from './addenda'

import { MorganError } from './client'
import { archiveDiagram } from './diagram/diagrams'
import { fitFrame, checkNodeType } from './diagram/members'
import { liveDiagram } from './diagram/lookup'
import { plainKind } from './diagram/edges'
import {
  NOTE_HEIGHT, NOTE_WIDTH, checkPosition, checkSize, checkText, defaultColor,
} from './rules'
import type { StoredTask } from './statuses'
import type { Kind, Store, Stored, StoredNote } from './store'
import { liveNotes } from './store'
import { filled } from './task-runs'
import type { Reading } from './task-runs'
import { readTask } from './tasks'

type StoredLine = Line & Stored
type StoredDiagram = Diagram & Stored

/** Notes, lines and archiving in the in-memory client, by the Rust core's rules. */
export function createNote(store: Store, author: Author, args: { board: string; note: NoteInit }) {
  const board = store.live('board', args.board, 'Board') as Board & Stored
  const init = args.note
  const notes = liveNotes(store, args.board)
  if (board.layout !== 'whiteboard') throw new MorganError('invalid', 'A taskboard has tasks, not notes: use create_task')
  const top = notes.reduce((max, note) => Math.max(max, note.z), 0)
  const id = crypto.randomUUID()
  const at = store.now()
  const note: StoredNote = {
    id, address: `morgan://note/${id}`, boardId: args.board, text: checkText(init.text),
    color: init.color ?? defaultColor(author), author,
    x: checkPosition(init.x), y: checkPosition(init.y),
    w: checkSize(init.w ?? NOTE_WIDTH), h: checkSize(init.h ?? NOTE_HEIGHT), z: top + 1,
    diagram: null, nodeType: null, ownColor: null, archivedAt: null, createdAt: at,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'note', id, board: args.board }, note)
  return { value: { ...note, addenda: [] } as Note, change: tx.commit() }
}

export function updateNote(store: Store, author: Author, args: { note: string; patch: NotePatch }) {
  const old = store.live('note', args.note, 'Note') as StoredNote
  checkMemberPatch(store, old, args.patch)
  const tx = store.begin(author)
  tx.update<StoredNote>({ kind: 'note', id: old.id, board: old.boardId }, notePatchFields(args.patch))
  const diagram = old.diagram
  if (diagram != null) fitFrame({ store, tx }, diagram)
  return { value: withAddenda(store, store.get('note', old.id) as StoredNote), change: tx.commit() }
}

/** Only a member has a type and its own colour; a member's type is one its diagram has. */
function checkMemberPatch(store: Store, old: StoredNote, patch: NotePatch): void {
  const diagram = old.diagram
  if (diagram == null) {
    if (patch.nodeType != null || patch.ownColor !== undefined) throw new MorganError('invalid', 'Only a member has a type and its own color')
    return
  }
  if (patch.nodeType != null) checkNodeType(liveDiagram(store, diagram), patch.nodeType)
}

function notePatchFields(patch: NotePatch): Partial<StoredNote> {
  return {
    text: patch.text == null ? undefined : checkText(patch.text),
    color: patch.color ?? undefined,
    x: patch.x == null ? undefined : checkPosition(patch.x),
    y: patch.y == null ? undefined : checkPosition(patch.y),
    z: patch.z == null ? undefined : checkPosition(patch.z),
    w: patch.w == null ? undefined : checkSize(patch.w),
    h: patch.h == null ? undefined : checkSize(patch.h),
    nodeType: patch.nodeType ?? undefined,
    ownColor: patch.ownColor,
  }
}

export function createLine(store: Store, author: Author, args: { board: string; from: string; to: string }) {
  if (args.from === args.to) throw new MorganError('invalid', 'A line joins two different notes')
  store.live('board', args.board, 'Board')
  for (const end of [args.from, args.to]) {
    const note = store.live('note', end, 'Note') as StoredNote
    if (note.boardId !== args.board) throw new MorganError('invalid', `Note ${end} is on another board`)
  }
  const id = crypto.randomUUID()
  const line: StoredLine = {
    id, address: `morgan://line/${id}`, boardId: args.board, from: args.from, to: args.to,
    edge: plainKind(store, args.from, args.to), diagram: null, edgeType: null, arrow: null, label: null, archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'line', id, board: args.board }, line)
  return { value: line as Line, change: tx.commit() }
}

export function archive(store: Store, author: Author, uri: string) {
  if (uri.startsWith('morgan://addendum/')) throw new MorganError('invalid', 'An addendum is removed with note_remove_addendum, not with archive')
  if (uri.startsWith('morgan://comment/')) throw new MorganError('invalid', 'A comment is removed with task_comment_remove, not with archive')
  const match = /^morgan:\/\/(board|note|task|line|diagram)\/([\w-]+)$/.exec(uri)
  if (match == null) throw new MorganError('invalid', `${uri} is not an address that can be archived`)
  const kind = match[1] as Kind
  if (kind === 'diagram') return archiveDiagram(store, author, match[2])
  const record = store.live(kind, match[2], uri)
  const board = typeof record.boardId === 'string' ? record.boardId : record.id
  const tx = store.begin(author)
  tx.update({ kind, id: record.id, board }, { archivedAt: store.now() })
  return { change: tx.commit() }
}


/** A board with its live notes and lines, or its tasks by status and order; `working` names agents running now. */
export function content(store: Store, board: Board, working: Set<string> = new Set()) {
  const notes = liveNotes(store, board.id)
  const live = new Set(notes.map((note) => note.id))
  const lines = store.all<StoredLine>('line', board.id)
    .filter((line) => line.archivedAt == null && live.has(line.from) && live.has(line.to))
  const diagrams = store.all<StoredDiagram>('diagram', board.id).filter((diagram) => diagram.archivedAt == null)
  const rank = (status: string) => board.statuses.findIndex((known) => known.id === status)
  const tasks: Task[] = store.all<StoredTask>('task', board.id)
    .filter((task) => task.archivedAt == null)
    .toSorted((a, b) => rank(a.status) - rank(b.status) || (a.order < b.order ? -1 : 1))
    .map((task) => filled({ store, working }, board, task))
  return { board, notes: notes.map((note) => withAddenda(store, note)), lines: lines as Line[], diagrams: diagrams as Diagram[], tasks }
}

/** A note, task, line, addendum or change by address; boards are read by the caller. */
export function readItem({ store, working }: Reading, kind: string, id: string): Item | undefined {
  if (kind === 'task') {
    const task = readTask({ store, working }, id)
    return task == null ? undefined : { kind, ...task }
  }
  if (kind === 'note') {
    const record = store.get(kind, id) as StoredNote | undefined
    return record == null ? undefined : { kind, ...withAddenda(store, record) }
  }
  if (kind === 'line' || kind === 'diagram' || kind === 'addendum' || kind === 'comment') {
    const record = store.get(kind, id)
    return record == null ? undefined : ({ kind, ...record } as unknown as Item)
  }
  const change = kind === 'change' ? store.change(id) : undefined
  return change == null ? undefined : { kind: 'change', ...change }
}
