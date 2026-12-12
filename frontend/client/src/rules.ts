import type { Author, Column, Layout, NoteColor } from '@morgan/protocol'

import { MorganError } from './client'

/** The same rules the Rust core applies, for the in-memory client. */
export function cleanTitle(title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? 'Sem título' : trimmed
}

export function boardColumns(layout: Layout): Column[] {
  if (layout === 'whiteboard') return []
  return [
    { id: 'maybe', name: 'Talvez' },
    { id: 'doing', name: 'Fazendo' },
    { id: 'done', name: 'Feito' },
    { id: 'later', name: 'Depois' },
  ]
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
  if ([...text].length > TEXT_MAX) throw new MorganError('invalid', `O texto passa de ${TEXT_MAX} caracteres`)
  return text
}

export function checkPosition(value: number): number {
  if (!Number.isFinite(value)) throw new MorganError('invalid', 'Posição inválida')
  return value
}

export function checkSize(value: number): number {
  if (!Number.isFinite(value) || value < NOTE_MIN) throw new MorganError('invalid', `Uma nota tem ao menos ${NOTE_MIN} px`)
  return value
}
