import type { RefObject } from 'react'
import { between } from '@morgan/client'
import type { Board, Column, Note, NotePatch } from '@morgan/protocol'

import type { Over } from './types'

/** Edits sent but not yet confirmed; null hides a removed card. */
export type Pending = Record<string, (NotePatch & Pick<Partial<Note>, 'column' | 'order'>) | null>

/** A column and its cards, top first. */
export interface Lane { column: Column; cards: Note[] }

const byOrder = (a: Note, b: Note) => ((a.order ?? '') < (b.order ?? '') ? -1 : 1)

/** The cards as they are shown: what the daemon has, with pending edits laid over it. */
export function shown(notes: Record<string, Note>, pending: Pending): Note[] {
  return Object.values(notes).flatMap((note) => {
    const edit = pending[note.id]
    if (edit === null) return []
    return [edit == null ? note : { ...note, ...edit }]
  })
}

export function lanes(board: Board | null, cards: Note[]): Lane[] {
  if (board == null) return []
  return board.columns.map((column) => ({
    column,
    cards: cards.filter((card) => card.column === column.id).toSorted(byOrder),
  }))
}

/** The key that puts a card at `index` among the other cards of `column`. */
export function orderAt(cards: Note[], where: { column: string; moving: string; index: number }): string {
  const keys = cards
    .filter((card) => card.column === where.column && card.id !== where.moving && card.order != null)
    .map((card) => card.order as string)
    .toSorted()
  const at = Math.min(where.index, keys.length)
  return between(keys[at - 1] ?? null, keys[at] ?? null)
}

/** The cards of `column`, top first. */
const inColumn = (cards: Note[], column: string) => cards.filter((card) => card.column === column).toSorted(byOrder)

/**
 * Where a card let go at `over` goes, counted among the other cards of that column; null when that is
 * where it already is, so letting go in place writes nothing.
 */
export function dropIndex(cards: Note[], over: Over, moving: Note): number | null {
  const column = inColumn(cards, over.column)
  const others = column.filter((card) => card.id !== moving.id)
  const at = others.findIndex((card) => card.id === over.card)
  const index = at < 0 ? others.length : at + (over.after ? 1 : 0)
  const now = column.findIndex((card) => card.id === moving.id)
  return now === index ? null : index
}

/** Where the line that shows the landing place sits in a lane: next to the card it names, or after the last shown card. */
export function markIn(cards: Note[], over: Over | null, dragging: string | null): { card: string; after: boolean } | null {
  if (over == null || dragging == null) return null
  if (over.card != null) return { card: over.card, after: over.after }
  const last = cards.filter((card) => card.id !== dragging).at(-1)
  return last == null ? null : { card: last.id, after: true }
}

/** A card shows its first line as the title and the next lines under it. */
export function split(text: string): { title: string; rest: string } {
  const cut = text.indexOf('\n')
  return cut < 0 ? { title: text, rest: '' } : { title: text.slice(0, cut), rest: text.slice(cut + 1) }
}

/** The column that folds away what is not for now. */
export const LATER = 'later'
/** How many cards a folded Depois still shows. */
export const FOLDED = 2

export interface SheetRefs {
  title: RefObject<HTMLTextAreaElement | null>
  body: RefObject<HTMLTextAreaElement | null>
}

/** The text in its two fields: the first line, and the rest after it. */
export function parts(text: string): [string, string] {
  const at = text.indexOf('\n')
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]
}

/** The two fields as one text again; `before` itself when nothing was written. */
export function written(refs: SheetRefs, before: string): string {
  const [oldTitle, oldBody] = parts(before)
  // A field not open (the body shown drawn, say) keeps what it had.
  const [title, body] = [refs.title.current?.value ?? oldTitle, refs.body.current?.value ?? oldBody]
  if (title === oldTitle && body === oldBody) return before
  return body === '' ? title : `${title}\n${body}`
}
