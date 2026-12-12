import type { Column, Layout } from '@morgan/protocol'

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
