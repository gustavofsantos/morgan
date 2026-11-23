// Which tool a press goes to (#152), as a pure rule. Panning overrides the active tool: the middle
// button and a held Space always pan. Otherwise the active tool decides what it takes.
import type { Hit } from '../render/hit'
import type { Tool } from '../viewport'

export type ToolName = 'pointer' | 'hand' | 'place' | 'connection' | 'shape' | 'text'

const PRIMARY = 0
const MIDDLE = 1

export type PressFacts = { tool: Tool; hit: Hit; button: number; spaceHeld: boolean }

/**
 * The Pointer's presses: a connection's click and double-click go to the canvas pointer
 * (render/pointer.ts); an anchor dot or a selected connector's grip starts a connector drag (#156).
 */
function pointerRoute(hit: Hit): ToolName | null {
  if (hit.kind === 'anchor' || hit.kind === 'connector') return 'connection'
  return hit.kind === 'edge' ? null : 'pointer'
}

function primaryRoute(tool: Tool, hit: Hit): ToolName | null {
  switch (tool) {
    case 'pointer':
      return pointerRoute(hit)
    case 'hand':
      return 'hand'
    case 'shape':
    case 'text':
      // Drawing a shape (#155) or placing text (#157) starts anywhere, over items too.
      return tool
    case 'connection':
      // From any item, an anchor dot, or empty canvas (a free start) (#156).
      return hit.kind === 'edge' ? null : 'connection'
    case 'comment':
      // Clicks pick a target (boardMouse.ts); a drag on empty board pans (docs/design.md, "Comment Tool").
      return hit.kind === 'canvas' ? 'hand' : null
    default:
      return hit.kind === 'canvas' ? 'place' : null
  }
}

/** The tool that takes this press, or null when no tool does (the press stays a plain DOM event). */
export function routePress({ tool, hit, button, spaceHeld }: PressFacts): ToolName | null {
  if (button === MIDDLE || (spaceHeld && button === PRIMARY)) return 'hand'
  if (button !== PRIMARY) return null
  return primaryRoute(tool, hit)
}
