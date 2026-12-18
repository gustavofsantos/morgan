import type { WhiteboardEvent } from './types'

export interface Key { key: string; meta: boolean; shift: boolean; repeat: boolean }

const ZOOM_STEP = 1.25

/** The keys that mean one thing on the board, whatever is selected. */
const PLAIN = new Map<string, WhiteboardEvent>([
  ['Backspace', { type: 'remove' }],
  ['Delete', { type: 'remove' }],
  ['Enter', { type: 'enter' }],
  ['F2', { type: 'edit' }],
  ['Escape', { type: 'escape' }],
  ['c', { type: 'connect' }],
  ['n', { type: 'addNote' }],
  ['ArrowUp', { type: 'arrow', by: -1 }],
  ['ArrowLeft', { type: 'arrow', by: -1 }],
  ['ArrowDown', { type: 'arrow', by: 1 }],
  ['ArrowRight', { type: 'arrow', by: 1 }],
])

/** The board's keyboard, outside a note being written. */
export function keyDown(key: Key): WhiteboardEvent | null {
  if (key.meta) return command(key)
  if (key.key === ' ') return key.repeat ? null : { type: 'space', down: true }
  return PLAIN.get(key.key) ?? null
}

function command(key: Key): WhiteboardEvent | null {
  switch (key.key.toLowerCase()) {
    case 'z': return { type: key.shift ? 'redo' : 'undo' }
    case 'y': return { type: 'redo' }
    case '=':
    case '+': return { type: 'zoom', by: ZOOM_STEP }
    case '-': return { type: 'zoom', by: 1 / ZOOM_STEP }
    case '0': return { type: 'zoomReset' }
    default: return null
  }
}

export function keyUp(key: Pick<Key, 'key'>): WhiteboardEvent | null {
  return key.key === ' ' ? { type: 'space', down: false } : null
}
