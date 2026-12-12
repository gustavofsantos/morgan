import type { NoteColor } from '@morgan/protocol'

/** The seven note colours, in the order of the colour bar (docs/design.md). */
export const NOTE_COLORS: { id: NoteColor; fill: string; name: string }[] = [
  { id: 'yellow', fill: '#FFF0A8', name: 'Amarelo' },
  { id: 'orange', fill: '#FDD9B5', name: 'Laranja' },
  { id: 'pink', fill: '#F4C6EC', name: 'Rosa' },
  { id: 'purple', fill: '#DCCFF8', name: 'Roxo' },
  { id: 'blue', fill: '#CBE2FA', name: 'Azul' },
  { id: 'green', fill: '#CFEFC4', name: 'Verde' },
  { id: 'graphite', fill: '#E4E4E0', name: 'Grafite' },
]

const fills = Object.fromEntries(NOTE_COLORS.map((color) => [color.id, color.fill])) as Record<NoteColor, string>

export const fillOf = (color: NoteColor) => fills[color]
