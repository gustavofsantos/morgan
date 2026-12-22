import type { Author, NoteColor } from '@morgan/protocol'

import { MorganError } from './client'

/** The same rules the Rust core applies, for the in-memory client. */
export function cleanTitle(title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? 'Untitled' : trimmed
}

export const NOTE_WIDTH = 260
/** The least height a new note is drawn at; it grows with its text up to 320 px. */
export const NOTE_HEIGHT = 64
const NOTE_MIN = 40
const TEXT_MAX = 20_000

export function defaultColor(author: Author): NoteColor {
  return author.kind === 'agent' ? 'blue' : 'yellow'
}

export function checkText(text: string): string {
  if ([...text].length > TEXT_MAX) throw new MorganError('invalid', `The text is longer than ${TEXT_MAX} characters`)
  return text
}

export function checkPosition(value: number): number {
  if (!Number.isFinite(value)) throw new MorganError('invalid', 'Invalid position')
  return value
}

export function checkSize(value: number): number {
  if (!Number.isFinite(value) || value < NOTE_MIN) throw new MorganError('invalid', `A note is at least ${NOTE_MIN} px`)
  return value
}
