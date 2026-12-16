import type { Addendum, Author, Note } from '@morgan/protocol'

import { MorganError } from './client'
import type { Store, Stored } from './store'

type StoredAddendum = Addendum & Stored

const TEXT_MAX = 2000

/** The live addenda of a note, oldest first. */
export function addendaOf(store: Store, note: string): Addendum[] {
  return store.all<StoredAddendum>('addendum')
    .filter((addendum) => addendum.noteId === note && addendum.archivedAt == null)
    .toSorted((a, b) => a.createdAt - b.createdAt)
}

/** A stored note as clients read it: with its live addenda, which never enter the note's record. */
export function withAddenda(store: Store, note: Omit<Note, 'addenda'>): Note {
  return { ...note, addenda: addendaOf(store, note.id) }
}

function cleanText(text: string): string {
  const trimmed = text.trim()
  const count = [...trimmed].length
  if (count === 0 || count > TEXT_MAX) throw new MorganError('invalid', `Um adendo tem de 1 a ${TEXT_MAX} caracteres`)
  return trimmed
}

/** Adds a dated addendum to a live note, by the Rust core's rules. */
export function addAddendum(store: Store, author: Author, args: { note: string; text: string }) {
  const text = cleanText(args.text)
  const note = store.live('note', args.note, 'A nota') as Note & Stored
  store.live('board', note.boardId, 'O quadro')
  const id = crypto.randomUUID()
  const addendum: StoredAddendum = {
    id, address: `morgan://addendum/${id}`, noteId: note.id, boardId: note.boardId, text, author,
    createdAt: store.now(), archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'addendum', id, board: note.boardId }, addendum)
  return { value: addendum as Addendum, change: tx.commit() }
}

function whose(author: Author): string {
  return author.kind === 'person' ? 'da pessoa' : `de ${author.name}`
}

/** Archives an addendum: the person removes any, an agent only the ones it added. */
export function removeAddendum(store: Store, author: Author, args: { addendum: string }) {
  const old = store.live('addendum', args.addendum, 'O adendo') as StoredAddendum
  const own = old.author.kind === 'agent' && author.kind === 'agent' && old.author.name === author.name
  if (author.kind === 'agent' && !own) {
    throw new MorganError('not_author', `not_author: este adendo é ${whose(old.author)}; um agente só remove os adendos que acrescentou`)
  }
  const tx = store.begin(author)
  const value = tx.update<StoredAddendum>({ kind: 'addendum', id: old.id, board: old.boardId }, { archivedAt: store.now() })
  return { value: value as Addendum, change: tx.commit() }
}

/** Moves a note's live addenda to the board it goes to, inside the note's change. */
export function moveAddenda(store: Store, tx: ReturnType<Store['begin']>, move: { note: string; to: string }): void {
  for (const addendum of addendaOf(store, move.note)) {
    tx.update({ kind: 'addendum', id: addendum.id, board: move.to }, { boardId: move.to })
  }
}
