import type { Author, Board, Column, ColumnPatch } from '@morgan/protocol'

import { between, columnOf } from './cards'
import { MorganError } from './client'
import { liveNotes } from './store'
import type { Store, Stored, StoredNote } from './store'

type StoredBoard = Board & Stored

const NAME_MAX = 40
const COLUMNS_MAX = 20
const LIMIT_MAX = 999
const REQUIRED = new Set(['maybe', 'done'])

/** Kanban columns in the in-memory client, by the Rust core's rules: `maybe` and `done` stay. */
export function addColumn(store: Store, author: Author, args: { board: string; name: string; index?: number | null }) {
  const name = cleanName(args.name)
  return changeBoard({ store, author, board: args.board }, (columns) => {
    if (columns.length >= COLUMNS_MAX) throw new MorganError('invalid', `Um kanban tem no máximo ${COLUMNS_MAX} colunas`)
    const column: Column = { id: freshId(columns, name), name, color: null, collapsed: false, limit: null }
    const at = Math.min(args.index ?? columns.length, columns.length)
    return columns.toSpliced(at, 0, column)
  })
}

export function updateColumn(store: Store, author: Author, args: { board: string; column: string; patch: ColumnPatch }) {
  const { patch } = args
  const name = patch.name == null ? undefined : cleanName(patch.name)
  if (patch.limit != null && (patch.limit < 1 || patch.limit > LIMIT_MAX)) {
    throw new MorganError('invalid', `O limite de uma coluna vai de 1 a ${LIMIT_MAX}`)
  }
  return changeBoard({ store, author, board: args.board }, (columns) => {
    const at = position(columns, args.column)
    const old = columns[at]
    const column: Column = {
      ...old,
      name: name ?? old.name,
      color: patch.color === undefined ? old.color : patch.color,
      collapsed: patch.collapsed ?? old.collapsed,
      limit: patch.limit === undefined ? old.limit : patch.limit,
    }
    return columns.with(at, column)
  })
}

export function moveColumn(store: Store, author: Author, args: { board: string; column: string; index: number }) {
  return changeBoard({ store, author, board: args.board }, (columns) => {
    const at = position(columns, args.column)
    const rest = columns.toSpliced(at, 1)
    return rest.toSpliced(Math.min(args.index, rest.length), 0, columns[at])
  })
}

/** Removes a column; its cards go, in their order, to the bottom of `to` (`maybe` when absent). */
export function removeColumn(store: Store, author: Author, args: { board: string; column: string; to?: string | null }) {
  const board = kanban(store, args.board)
  const removed = board.columns[position(board.columns, args.column)]
  if (REQUIRED.has(removed.id)) {
    throw new MorganError('invalid', `A coluna ${removed.name} fica em todo kanban: dá para renomear, mudar a cor ou mover, não remover`)
  }
  const target = columnOf(board, args.to)
  if (target === removed.id) throw new MorganError('invalid', 'Os cartões vão para outra coluna, não para a que sai')
  const notes = liveNotes(store, board.id)
  const tx = store.begin(author)
  const at = store.now()
  let last = lastOrder(notes, target)
  for (const card of inOrder(notes, removed.id)) {
    const order = between(last, null)
    last = order
    tx.update<StoredNote>({ kind: 'note', id: card.id, board: board.id }, { column: target, order, columnAt: at })
  }
  const columns = board.columns.filter((known) => known.id !== removed.id)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { columns })
  return { value: value as Board, change: tx.commit() }
}

function changeBoard(at: { store: Store; author: Author; board: string }, change: (columns: Column[]) => Column[]) {
  const { store, author } = at
  const board = kanban(store, at.board)
  const columns = change(board.columns)
  const tx = store.begin(author)
  const value = tx.update<StoredBoard>({ kind: 'board', id: board.id, board: board.id }, { columns })
  return { value: value as Board, change: tx.commit() }
}

function kanban(store: Store, id: string): StoredBoard {
  const board = store.live('board', id, 'O quadro') as StoredBoard
  if (board.layout !== 'taskboard') throw new MorganError('invalid', 'Só um kanban tem colunas')
  return board
}

function position(columns: Column[], column: string): number {
  const at = columns.findIndex((known) => known.id === column)
  if (at < 0) throw new MorganError('invalid', `O quadro não tem a coluna ${column}`)
  return at
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '' || [...trimmed].length > NAME_MAX) {
    throw new MorganError('invalid', `O nome de uma coluna tem de 1 a ${NAME_MAX} caracteres`)
  }
  return trimmed
}

/** An id from the name, as the Rust core makes it: lowercase ASCII words joined by hyphens, not taken. */
export function freshId(columns: Column[], name: string): string {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== '')
  const base = words.length === 0 ? 'column' : words.join('-')
  const taken = new Set(columns.map((column) => column.id))
  let id = base
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`
  return id
}

function inOrder(notes: StoredNote[], column: string): StoredNote[] {
  const key = (note: StoredNote) => note.order ?? ''
  return notes.filter((note) => note.column === column).toSorted((a, b) => (key(a) < key(b) ? -1 : 1))
}

function lastOrder(notes: StoredNote[], column: string): string | null {
  const keys = notes.filter((note) => note.column === column && note.order != null).map((note) => note.order as string).toSorted()
  return keys.at(-1) ?? null
}
