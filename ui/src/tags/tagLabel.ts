// How a tag path is shown when space is short: chips keep the last segments, the Home tree caps its
// indent. Pure: no DOM. The full path always stays in the title and the accessible name.

/** Segments kept at the end of a chip's path when the path is longer than that. */
export const CHIP_SEGMENTS = 2

/** Tree depth past which Home stops indenting, so deep names keep their width. */
export const MAX_NAV_INDENT_DEPTH = 3

/** `ledger/posting` stays as is; `a/b/c/d/e` shows as `…/d/e`. */
export function shortTagPath(path: string): string {
  const segments = path.split('/')
  return segments.length <= CHIP_SEGMENTS ? path : `…/${segments.slice(-CHIP_SEGMENTS).join('/')}`
}

/** Left padding in px for a tree row at `depth`, capped at `MAX_NAV_INDENT_DEPTH`. */
export function navIndentPx(depth: number, step = 14): number {
  return Math.min(depth, MAX_NAV_INDENT_DEPTH) * step
}
