import type { Author, Board, Column, Line, Note } from '@morgan/protocol'

import { moveAddenda } from './addenda'
import { MorganError } from './client'
import { liveNotes } from './store'
import type { Store, Stored, StoredNote } from './store'

type StoredBoard = Board & Stored

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length
const NAME_MAX = 40

const digit = (key: string, at: number) => Math.max(DIGITS.indexOf(key[at] ?? '0'), 0)

/** A key after `low` and before `high`, as the Rust core's `between`: cards sort by these. */
export function between(low: string | null, high: string | null): string {
  const lowKey = low ?? ''
  let bound = high
  let key = ''
  for (let at = 0; ; at += 1) {
    const a = digit(lowKey, at)
    if (bound != null && at >= Math.max(bound.length, lowKey.length)) bound = null
    const b = bound == null ? BASE : digit(bound, at)
    if (b > a + 1) return key + DIGITS[Math.floor((a + b) / 2)]
    key += DIGITS[a]
    if (b === a + 1) bound = null
  }
}

function columnOf(board: Board, column: string | null | undefined): string {
  const found = column == null ? board.columns[0] : board.columns.find((known: Column) => known.id === column)
  if (found == null) throw new MorganError('invalid', `O quadro não tem a coluna ${column ?? ''}`)
  return found.id
}

/** An order key for position `index` among the cards of `column`, leaving `moving` out. */
function slot(notes: StoredNote[], where: { column: string; moving?: string; index: number }): string {
  const { column, moving, index } = where
  const keys = notes
    .filter((note) => note.column === column && note.id !== moving && note.order != null)
    .map((note) => note.order as string)
    .toSorted()
  const at = Math.min(index, keys.length)
  return between(keys[at - 1] ?? null, keys[at] ?? null)
}

/** Where a new note goes: nowhere special on a whiteboard, the top of a column on a taskboard. */
export function placeNew(board: Board, notes: StoredNote[], column: string | null | undefined) {
  if (board.layout === 'whiteboard') {
    if (column != null) throw new MorganError('invalid', 'Só as notas de um taskboard ficam em colunas')
    return { column: null, order: null }
  }
  const id = columnOf(board, column)
  return { column: id, order: slot(notes, { column: id, index: 0 }) }
}

export function moveNote(store: Store, author: Author, args: { note: string; column: string; index?: number | null }) {
  const old = store.live('note', args.note, 'A nota') as StoredNote
  const board = store.live('board', old.boardId, 'O quadro') as StoredBoard
  if (board.layout !== 'taskboard') throw new MorganError('invalid', 'Só os cartões de um taskboard mudam de coluna')
  const column = columnOf(board, args.column)
  const order = slot(liveNotes(store, board.id), { column, moving: old.id, index: args.index ?? 0 })
  const tx = store.begin(author)
  const value = tx.update<StoredNote>({ kind: 'note', id: old.id, board: board.id }, { column, order })
  return { value: { ...value, addenda: [] } as Note, change: tx.commit() }
}

/** Takes a note off its whiteboard to the top of the taskboard's first column, in one change. */
export function sendNote(store: Store, author: Author, args: { note: string; board: string }) {
  const old = store.live('note', args.note, 'A nota') as StoredNote
  const from = store.live('board', old.boardId, 'O quadro') as StoredBoard
  const board = store.live('board', args.board, 'O quadro') as StoredBoard
  if (from.layout !== 'whiteboard' || board.layout !== 'taskboard') {
    throw new MorganError('invalid', 'Uma nota vai de um whiteboard para um taskboard')
  }
  const tx = store.begin(author)
  const lines = store.all<Line & Stored>('line', from.id)
    .filter((line) => line.archivedAt == null && (line.from === old.id || line.to === old.id))
  for (const line of lines) tx.update({ kind: 'line', id: line.id, board: from.id }, { archivedAt: store.now() })
  const notes = liveNotes(store, board.id)
  const top = notes.reduce((max, note) => Math.max(max, note.z), 0)
  const value = tx.update<StoredNote>({ kind: 'note', id: old.id, board: board.id }, {
    boardId: board.id, ...placeNew(board, notes, null), originBoardId: from.id, z: top + 1,
  })
  moveAddenda(store, tx, { note: old.id, to: board.id })
  tx.touch(from.id)
  return { value: { ...value, addenda: [] } as Note, change: tx.commit() }
}

export function renameColumn(store: Store, author: Author, args: { board: string; column: string; name: string }) {
  const name = args.name.trim()
  if (name === '' || [...name].length > NAME_MAX) {
    throw new MorganError('invalid', `O nome de uma coluna tem de 1 a ${NAME_MAX} caracteres`)
  }
  const board = store.live('board', args.board, 'O quadro') as StoredBoard
  const column = columnOf(board, args.column)
  const columns = board.columns.map((known) => (known.id === column ? { ...known, name } : known))
  const tx = store.begin(author)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { columns })
  return { value: value as Board, change: tx.commit() }
}
