// The canvas's colours, read from the board's CSS tokens (docs/design.md, "Colour"), so the canvas
// follows the same light and dark values as the DOM nodes.
export type Theme = {
  nodeBg: string
  nodeBorder: string
  line: string
  connector: string
  accent: string
  postitBg: string
  postitBorder: string
}

const TOKENS: Record<keyof Theme, [string, string]> = {
  nodeBg: ['--node-bg', '#ffffff'],
  nodeBorder: ['--node-border', '#e4e4e0'],
  line: ['--node-line', '#edede9'],
  connector: ['--node-connector', '#a1a1a6'],
  accent: ['--board-accent', '#2f5bea'],
  postitBg: ['--postit-bg', '#fff4c2'],
  postitBorder: ['--postit-border', '#e8d98a'],
}

/** Reads the tokens from the board element; a missing token falls back to the light value. */
export function readTheme(board: Element): Theme {
  const style = getComputedStyle(board)
  const theme = {} as Theme
  for (const key of Object.keys(TOKENS) as (keyof Theme)[]) {
    const [token, fallback] = TOKENS[key]
    theme[key] = style.getPropertyValue(token).trim() || fallback
  }
  return theme
}
