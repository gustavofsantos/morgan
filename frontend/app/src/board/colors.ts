import type { NoteColor } from '@morgan/protocol'

/** The seven note colours, in the order of the colour bar (docs/design.md). */
export const NOTE_COLORS: { id: NoteColor; fill: string; name: string }[] = [
  { id: 'yellow', fill: '#FFF0A8', name: 'Yellow' },
  { id: 'orange', fill: '#FDD9B5', name: 'Orange' },
  { id: 'pink', fill: '#F4C6EC', name: 'Pink' },
  { id: 'purple', fill: '#DCCFF8', name: 'Purple' },
  { id: 'blue', fill: '#CBE2FA', name: 'Blue' },
  { id: 'green', fill: '#CFEFC4', name: 'Green' },
  { id: 'graphite', fill: '#E4E4E0', name: 'Graphite' },
]

const fills = Object.fromEntries(NOTE_COLORS.map((color) => [color.id, color.fill])) as Record<NoteColor, string>

export const fillOf = (color: NoteColor) => fills[color]
