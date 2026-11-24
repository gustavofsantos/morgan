// The terminal's geometry (#184). The grid is what the PTY knows; the font follows the zoom, never
// the grid, so zooming never resizes the PTY. The grid changes only when the person resizes the node.
import type { Grid } from './core'

/** The font the grid is measured at (world pixels); on screen it is `BASE_FONT × zoom`. */
export const BASE_FONT = 13
/** The header's height and the screen's padding, in world pixels (docs/design.md). */
export const HEADER = 24
export const PADDING = 8
/** The smallest grid a node can fit: the node's minimum size holds 20×5 cells. */
export const MIN_GRID: Grid = { cols: 20, rows: 5 }

export type Size = { w: number; h: number }

/** The cells that fit in a node of `box` (world pixels) when one cell is `cell` (world pixels). */
export function fitGrid(box: Size, cell: Size): Grid {
  const cols = Math.floor((box.w - 2 * PADDING) / Math.max(cell.w, 1))
  const rows = Math.floor((box.h - HEADER - 2 * PADDING) / Math.max(cell.h, 1))
  return { cols: Math.max(MIN_GRID.cols, cols), rows: Math.max(MIN_GRID.rows, rows) }
}

/** The font size on screen for a settled zoom. */
export const fontSizeFor = (zoom: number) => Math.max(4, Math.round(BASE_FONT * zoom * 100) / 100)

export const sameGrid = (a: Grid, b: Grid) => a.cols === b.cols && a.rows === b.rows
