import type { WhiteboardEvent } from './types'

export interface Key { key: string; meta: boolean; shift: boolean; repeat: boolean }

const ZOOM_STEP = 1.25

/** The board's keyboard, outside a note being written. */
export function keyDown(key: Key): WhiteboardEvent | null {
  if (key.meta) return command(key)
  switch (key.key) {
    case ' ': return key.repeat ? null : { type: 'space', down: true }
    case 'Backspace':
    case 'Delete': return { type: 'remove' }
    case 'Enter': return { type: 'edit' }
    default: return null
  }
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
