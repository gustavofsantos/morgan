import { between } from '@morgan/client'
import type { Board, Column, Note, NotePatch } from '@morgan/protocol'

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

/** A card shows its first line as the title and the next lines under it. */
export function split(text: string): { title: string; rest: string } {
  const cut = text.indexOf('\n')
  return cut < 0 ? { title: text, rest: '' } : { title: text.slice(0, cut), rest: text.slice(cut + 1) }
}

/** The column that folds away what is not for now. */
export const LATER = 'later'
/** How many cards a folded Depois still shows. */
export const FOLDED = 2
