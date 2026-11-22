// Which components the DOM board mounts: the ones near the viewport, never all 2,000. Pure rules plus a
// small external store for `useSyncExternalStore`, so Board re-renders only when the set changes, not on
// every pan frame.
import type { SpatialQuery } from '../scene/store'
import { isOverview } from './lod'

export type View = { x: number; y: number; scale: number }
export type Size = { width: number; height: number }

/** What to mount. `all` when the board has no size yet (tests, first layout): mount everything. */
export type VisibleSet = { readonly all: boolean; readonly overview: boolean; readonly ids: ReadonlySet<string> }

/** How far past the viewport components stay mounted, as a share of its size, so a short pan mounts nothing. */
const MARGIN = 0.5

export const EVERYTHING: VisibleSet = { all: true, overview: false, ids: new Set() }

export type VisibleInput = { view: View; size: Size; query: SpatialQuery; pinned: Iterable<string> }

/** The ids to mount for a view: those in the viewport plus a margin, and `pinned` ones (being edited or dragged). */
export function visibleIds({ view, size, query, pinned }: VisibleInput): VisibleSet {
  if (size.width <= 0 || size.height <= 0) return EVERYTHING
  const ids = new Set(pinned)
  if (isOverview(view.scale)) return { all: false, overview: true, ids }
  const w = size.width / view.scale
  const h = size.height / view.scale
  const left = -view.x / view.scale
  const top = -view.y / view.scale
  const rect = { x: left - w * MARGIN, y: top - h * MARGIN, w: w * (1 + 2 * MARGIN), h: h * (1 + 2 * MARGIN) }
  for (const id of query.queryRect(rect)) ids.add(id)
  return { all: false, overview: false, ids }
}

export function sameVisible(a: VisibleSet, b: VisibleSet): boolean {
  if (a.all !== b.all || a.overview !== b.overview || a.ids.size !== b.ids.size) return false
  for (const id of a.ids) if (!b.ids.has(id)) return false
  return true
}

export type VisibleNodes = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => VisibleSet
  /** Recomputes now; the caller batches calls (one per animation frame). */
  update: () => void
}

export type VisibleInputs = { view: () => View; size: () => Size; query: SpatialQuery; pinned: () => Iterable<string> }

/** The set as an external store. `update` keeps the old snapshot (no notification) while the set is unchanged. */
export function createVisibleNodes(inputs: VisibleInputs): VisibleNodes {
  const listeners = new Set<() => void>()
  const compute = () => visibleIds({ view: inputs.view(), size: inputs.size(), query: inputs.query, pinned: inputs.pinned() })
  let snapshot = compute()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    update() {
      const next = compute()
      if (sameVisible(snapshot, next)) return
      snapshot = next
      for (const listener of listeners) listener()
    },
  }
}
