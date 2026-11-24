// The board's tool keys, and its cursor for the active tool and gesture (board.css `data-cursor`).
import type { Tool } from './viewport'

const CROSSHAIR_TOOLS: readonly Tool[] = ['connection', 'comment', 'shape']

/** The board's cursor (board.css `data-cursor`): grabbing while panning, grab for the Hand or Space, a text caret for the Text tool. */
export function cursorFor(tool: Tool, { panning, spaceHeld }: { panning: boolean; spaceHeld: boolean }): string {
  if (panning) return 'grabbing'
  if (tool === 'hand' || spaceHeld) return 'grab'
  if (tool === 'text') return 'text'
  return CROSSHAIR_TOOLS.includes(tool) ? 'crosshair' : ''
}


/** The key that picks each tool (docs/design.md, "Interaction"). */
export const TOOL_KEYS: Record<string, Tool> = { v: 'pointer', h: 'hand', d: 'doc', c: 'connection', n: 'postit', l: 'todo', s: 'session', r: 'shape', t: 'text' }
