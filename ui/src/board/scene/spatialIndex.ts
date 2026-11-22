// Spatial index over placed items, in world coordinates: a uniform grid of square cells.
//
// Why a grid, not an R-tree: board items are small and similar in size (most are 100 to 800 world px
// against 256 px cells), so a point or viewport query touches a handful of cells, and an insert or
// remove is one set update per cell. A packed R-tree wins only for very uneven item sizes; it could
// replace this file behind the same API. Items larger than a few thousand px span many cells; that
// costs memory, not correctness. A query whose range covers more cells than are occupied walks the
// occupied cells instead, so a whole-board query stays proportional to the items.
//
// Hidden behind this API: callers never see cells, keys or stamps.
import { distanceToRect, intersects, type Rect } from './geometry'

export type SpatialIndex = {
  /** Adds an item, or moves it when `id` is already indexed. */
  insert(id: string, rect: Rect): void
  update(id: string, rect: Rect): void
  remove(id: string): void
  /** Ids whose bounds touch the rectangle (edges included). Unordered. */
  queryRect(rect: Rect): string[]
  /** Ids whose bounds are within `tolerance` world px of the point (0 inside a box). Unordered. */
  queryPoint(x: number, y: number, tolerance?: number): string[]
  readonly size: number
}

type Entry = { rect: Rect; cells: number[]; stamp: number }
type Cell = { cx: number; cy: number; ids: Set<string> }
type CellRange = { x0: number; y0: number; x1: number; y1: number }

// Cell keys pack two signed cell coordinates into one number, exact below 2^53.
const OFFSET = 2 ** 20
const STRIDE = 2 ** 21
const cellKey = (cx: number, cy: number): number => (cx + OFFSET) * STRIDE + (cy + OFFSET)

function rangeOf(rect: Rect, cellSize: number): CellRange {
  return {
    x0: Math.floor(rect.x / cellSize),
    y0: Math.floor(rect.y / cellSize),
    x1: Math.floor((rect.x + rect.w) / cellSize),
    y1: Math.floor((rect.y + rect.h) / cellSize),
  }
}

const inRange = (cell: Cell, range: CellRange): boolean =>
  cell.cx >= range.x0 && cell.cx <= range.x1 && cell.cy >= range.y0 && cell.cy <= range.y1

export function createSpatialIndex(cellSize = 256): SpatialIndex {
  const cells = new Map<number, Cell>()
  const entries = new Map<string, Entry>()
  let stamp = 0

  /** Calls `visit` with the occupied cells in the range: by range when it is small, by occupancy when it is large. */
  const forEachCell = (range: CellRange, visit: (cell: Cell) => void): void => {
    const area = (range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1)
    if (area > cells.size) {
      for (const cell of cells.values()) if (inRange(cell, range)) visit(cell)
      return
    }
    for (let cx = range.x0; cx <= range.x1; cx++) {
      for (let cy = range.y0; cy <= range.y1; cy++) {
        const cell = cells.get(cellKey(cx, cy))
        if (cell) visit(cell)
      }
    }
  }

  const unlink = (id: string, entry: Entry): void => {
    for (const key of entry.cells) {
      const cell = cells.get(key)
      cell?.ids.delete(id)
      if (cell?.ids.size === 0) cells.delete(key)
    }
  }

  const link = (id: string, rect: Rect): number[] => {
    const keys: number[] = []
    const range = rangeOf(rect, cellSize)
    for (let cx = range.x0; cx <= range.x1; cx++) {
      for (let cy = range.y0; cy <= range.y1; cy++) {
        const key = cellKey(cx, cy)
        const cell = cells.get(key) ?? { cx, cy, ids: new Set<string>() }
        cell.ids.add(id)
        cells.set(key, cell)
        keys.push(key)
      }
    }
    return keys
  }

  const put = (id: string, rect: Rect): void => {
    const old = entries.get(id)
    if (old) unlink(id, old)
    entries.set(id, { rect, cells: link(id, rect), stamp: 0 })
  }

  const queryRect = (rect: Rect): string[] => {
    stamp++
    const found: string[] = []
    forEachCell(rangeOf(rect, cellSize), (cell) => {
      for (const id of cell.ids) {
        const entry = entries.get(id)
        if (!entry || entry.stamp === stamp) continue
        entry.stamp = stamp
        if (intersects(entry.rect, rect)) found.push(id)
      }
    })
    return found
  }

  return {
    insert: put,
    update: put,
    remove(id) {
      const entry = entries.get(id)
      if (!entry) return
      unlink(id, entry)
      entries.delete(id)
    },
    queryRect,
    queryPoint(x, y, tolerance = 0) {
      const candidates = queryRect({ x: x - tolerance, y: y - tolerance, w: tolerance * 2, h: tolerance * 2 })
      return candidates.filter((id) => {
        const entry = entries.get(id)
        return entry !== undefined && distanceToRect(x, y, entry.rect) <= tolerance
      })
    },
    get size() {
      return entries.size
    },
  }
}
