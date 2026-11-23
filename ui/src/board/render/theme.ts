// The canvas's colours, read from the board's CSS tokens (docs/design.md, "Colour"), so the canvas
// follows the same light and dark values as the DOM nodes.
import { PALETTE, PALETTE_FALLBACK, type PaletteColors, type PaletteName } from '../shapePalette'

export type Theme = {
  /** Text colour inside shapes. */
  fg: string
  /** The shape palette (#155): a fill and a stroke per name. */
  palette: Record<PaletteName, PaletteColors>
  nodeBg: string
  nodeBorder: string
  line: string
  connector: string
  accent: string
  postitBg: string
  postitBorder: string
}

const TOKENS: Record<Exclude<keyof Theme, 'palette'>, [string, string]> = {
  fg: ['--node-fg', '#18181b'],
  nodeBg: ['--node-bg', '#ffffff'],
  nodeBorder: ['--node-border', '#e4e4e0'],
  line: ['--node-line', '#edede9'],
  connector: ['--node-connector', '#a1a1a6'],
  accent: ['--board-accent', '#2f5bea'],
  postitBg: ['--postit-bg', '#fff4c2'],
  postitBorder: ['--postit-border', '#e8d98a'],
}

function readPalette(style: CSSStyleDeclaration): Theme['palette'] {
  const read = (token: string, fallback: string) => style.getPropertyValue(token).trim() || fallback
  return Object.fromEntries(
    PALETTE.map((name) => [name, { fill: read(`--shape-${name}-fill`, PALETTE_FALLBACK[name].fill), stroke: read(`--shape-${name}-stroke`, PALETTE_FALLBACK[name].stroke) }]),
  ) as Theme['palette']
}

/** Reads the tokens from the board element; a missing token falls back to the light value. */
export function readTheme(board: Element): Theme {
  const style = getComputedStyle(board)
  const theme = { palette: readPalette(style) } as Theme
  for (const key of Object.keys(TOKENS) as (keyof typeof TOKENS)[]) {
    const [token, fallback] = TOKENS[key]
    theme[key] = style.getPropertyValue(token).trim() || fallback
  }
  return theme
}
