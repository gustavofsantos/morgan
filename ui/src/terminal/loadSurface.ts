// The real `LoadSurface` (#184): lazy-loads xterm.js and builds the surface with the board's
// terminal tokens (`--terminal-*` in board.css, light and dark) and the monospace font.
import { isMac } from './keys'
import type { LoadSurface } from './viewMachine'
import { createSurface, loadXterm, type SurfaceOptions } from './xtermSurface'

const TOKENS = {
  background: '--terminal-bg', foreground: '--terminal-fg', cursor: '--terminal-cursor', selectionBackground: '--terminal-selection',
  black: '--terminal-black', red: '--terminal-red', green: '--terminal-green', yellow: '--terminal-yellow',
  blue: '--terminal-blue', magenta: '--terminal-magenta', cyan: '--terminal-cyan', white: '--terminal-white',
  brightBlack: '--terminal-bright-black', brightRed: '--terminal-bright-red', brightGreen: '--terminal-bright-green', brightYellow: '--terminal-bright-yellow',
  brightBlue: '--terminal-bright-blue', brightMagenta: '--terminal-bright-magenta', brightCyan: '--terminal-bright-cyan', brightWhite: '--terminal-bright-white',
} as const

/** The terminal's colours, read from the element's CSS tokens so the theme owns them. */
export function themeFrom(element: Element): SurfaceOptions['theme'] {
  const style = getComputedStyle(element)
  const theme: Record<string, string> = {}
  for (const [name, token] of Object.entries(TOKENS)) {
    const value = style.getPropertyValue(token).trim()
    if (value) theme[name] = value
  }
  return theme
}

export const FONT_FAMILY = "'JetBrains Mono Variable', ui-monospace, 'SF Mono', Menlo, monospace"

export const loadRealSurface: LoadSurface = async ({ element, grid, fontSize }, handlers) => {
  const lib = await loadXterm()
  const mac = isMac(typeof navigator === 'undefined' ? '' : navigator.platform)
  return createSurface(lib, { element, grid, fontSize, fontFamily: FONT_FAMILY, theme: themeFrom(element), mac }, handlers)
}
