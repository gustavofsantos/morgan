import type { Author, Board, Item, Line, Note, NoteInit, NotePatch } from '@morgan/protocol'

import { withAddenda } from './addenda'

import { placeNew } from './cards'
import { MorganError } from './client'
import {
  NOTE_HEIGHT, NOTE_WIDTH, checkPosition, checkSize, checkText, defaultColor,
} from './rules'
import type { Kind, Store, Stored, StoredNote } from './store'
import { liveNotes } from './store'

type StoredLine = Line & Stored

/** Notes, lines and archiving in the in-memory client, by the Rust core's rules. */
export function createNote(store: Store, author: Author, args: { board: string; note: NoteInit }) {
  const board = store.live('board', args.board, 'O quadro') as Board & Stored
  const init = args.note
  const notes = liveNotes(store, args.board)
  const top = notes.reduce((max, note) => Math.max(max, note.z), 0)
  const place = placeNew(board, notes, init.column)
  const id = crypto.randomUUID()
  const note: StoredNote = {
    id, address: `morgan://note/${id}`, boardId: args.board, text: checkText(init.text),
    color: init.color ?? defaultColor(author), author,
    x: checkPosition(init.x), y: checkPosition(init.y),
    w: checkSize(init.w ?? NOTE_WIDTH), h: checkSize(init.h ?? NOTE_HEIGHT), z: top + 1,
    ...place, originBoardId: null, archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'note', id, board: args.board }, note)
  return { value: { ...note, addenda: [] } as Note, change: tx.commit() }
}

export function updateNote(store: Store, author: Author, args: { note: string; patch: NotePatch }) {
  const old = store.live('note', args.note, 'A nota') as StoredNote
  const { patch } = args
  const tx = store.begin(author)
  const value = tx.update<StoredNote>({ kind: 'note', id: old.id, board: old.boardId }, {
    text: patch.text == null ? undefined : checkText(patch.text),
    color: patch.color ?? undefined,
    x: patch.x == null ? undefined : checkPosition(patch.x),
    y: patch.y == null ? undefined : checkPosition(patch.y),
    z: patch.z == null ? undefined : checkPosition(patch.z),
    w: patch.w == null ? undefined : checkSize(patch.w),
    h: patch.h == null ? undefined : checkSize(patch.h),
  })
  return { value: { ...value, addenda: [] } as Note, change: tx.commit() }
}

export function createLine(store: Store, author: Author, args: { board: string; from: string; to: string }) {
  if (args.from === args.to) throw new MorganError('invalid', 'Uma linha liga duas notas diferentes')
  store.live('board', args.board, 'O quadro')
  for (const end of [args.from, args.to]) {
    const note = store.live('note', end, 'A nota') as StoredNote
    if (note.boardId !== args.board) throw new MorganError('invalid', `A nota ${end} está em outro quadro`)
  }
  const id = crypto.randomUUID()
  const line: StoredLine = {
    id, address: `morgan://line/${id}`, boardId: args.board, from: args.from, to: args.to, archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'line', id, board: args.board }, line)
  return { value: line as Line, change: tx.commit() }
}

export function archive(store: Store, author: Author, uri: string) {
  if (uri.startsWith('morgan://addendum/')) throw new MorganError('invalid', 'Um adendo sai com note_remove_addendum, não com archive')
  const match = /^morgan:\/\/(board|note|line)\/([\w-]+)$/.exec(uri)
  if (match == null) throw new MorganError('invalid', `${uri} não é um endereço que se arquiva`)
  const kind = match[1] as Kind
  const record = store.live(kind, match[2], uri)
  const board = typeof record.boardId === 'string' ? record.boardId : record.id
  const tx = store.begin(author)
  tx.update({ kind, id: record.id, board }, { archivedAt: store.now() })
  return { change: tx.commit() }
}


export function content(store: Store, board: Board) {
  const notes = liveNotes(store, board.id)
  const live = new Set(notes.map((note) => note.id))
  const lines = store.all<StoredLine>('line', board.id)
    .filter((line) => line.archivedAt == null && live.has(line.from) && live.has(line.to))
  return { board, notes: notes.map((note) => withAddenda(store, note)), lines: lines as Line[] }
}

/** A note, line, addendum or change by address; boards are read by the caller. */
export function readItem(store: Store, kind: string, id: string): Item | undefined {
  if (kind === 'note') {
    const record = store.get(kind, id) as StoredNote | undefined
    return record == null ? undefined : { kind, ...withAddenda(store, record) }
  }
  if (kind === 'line' || kind === 'addendum') {
    const record = store.get(kind, id)
    return record == null ? undefined : ({ kind, ...record } as unknown as Item)
  }
  const change = kind === 'change' ? store.change(id) : undefined
  return change == null ? undefined : { kind: 'change', ...change }
}
