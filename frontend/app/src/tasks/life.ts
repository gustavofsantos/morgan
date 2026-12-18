import type { Note } from '@morgan/protocol'

/**
 * A card's lifetime: its age, from the day it was written, which stops counting once it is in Done; and how
 * long it has been in the column it is in. Both in whole days.
 */

const DAY = 86_400_000

export const DONE = 'done'

const days = (from: number, to: number) => Math.max(0, Math.floor((to - from) / DAY))

/** Days since the card was written, frozen on the day it came into Done; null for a card from before dates. */
export function lifetime(card: Note, now = Date.now()): number | null {
  if (card.createdAt == null) return null
  const end = card.column === DONE && card.columnAt != null ? card.columnAt : now
  return days(card.createdAt, end)
}

/** Days in the column it is in now. */
export const daysIn = (card: Note, now = Date.now()): number | null => (card.columnAt == null ? null : days(card.columnAt, now))

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const date = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** The sheet's line: "Lifetime 14 days · Created Dec 3 · 2 days in Doing". */
export function lifeLine(card: Note, column: string, now = Date.now()): string {
  const life = lifetime(card, now)
  if (life == null || card.createdAt == null) return ''
  const parts = [`Lifetime ${plural(life, 'day')}`, `Created ${date(card.createdAt)}`]
  const here = daysIn(card, now)
  if (card.column === DONE) parts.push(`Done ${card.columnAt == null ? '' : date(card.columnAt)}`.trim())
  else if (here != null) parts.push(`${plural(here, 'day')} in ${column}`)
  return parts.join(' · ')
}
