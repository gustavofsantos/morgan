// The DOM overlay of live components (#151): one React root per mounted component, each in its own
// container inside the board's world, kept in drawing order. Driven by the renderer's frame, outside
// any React render: it mounts a few new components per frame (the canvas previews the rest meanwhile)
// and unmounts the ones that left, so panning never re-renders the board.
import { startTransition, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

type Mounted = { root: Root; element: HTMLElement }

export type Overlay = {
  /** Ids mounted now. */
  mounted: () => ReadonlySet<string>
  /**
   * Shows `order` (drawing order), mounting at most `budget` new ones. With `keep`, components that left
   * stay mounted for now (the view is moving; unmounting mid-gesture costs frames). Returns true when
   * some are still waiting to mount.
   */
  sync: (order: readonly string[], options: { budget: number; keep: boolean }) => boolean
  /** Unmounts everything. */
  clear: () => void
}

/** Moves the mounted containers into drawing order, touching only the ones out of place. */
function arrange(layer: HTMLElement, order: readonly string[], roots: ReadonlyMap<string, Mounted>) {
  let previous: HTMLElement | null = null
  for (const id of order) {
    const element = roots.get(id)?.element
    if (!element) continue
    const expected: ChildNode | null = previous ? previous.nextSibling : layer.firstChild
    if (expected !== element) layer.insertBefore(element, expected)
    previous = element
  }
}

export function createOverlay(layer: HTMLElement, render: (id: string) => ReactNode): Overlay {
  const roots = new Map<string, Mounted>()
  const ids = new Set<string>()
  const unmount = (id: string) => {
    const mounted = roots.get(id)
    if (!mounted) return
    roots.delete(id)
    ids.delete(id)
    // Never synchronously inside another root's render or commit.
    queueMicrotask(() => {
      mounted.root.unmount()
      mounted.element.remove()
    })
  }
  return {
    mounted: () => ids,
    sync(order, { budget, keep }) {
      const wanted = new Set(order)
      if (!keep) for (const id of roots.keys()) if (!wanted.has(id)) unmount(id)
      let left = budget
      let waiting = false
      for (const id of order) {
        if (roots.has(id)) continue
        if (left <= 0) {
          waiting = true
          continue
        }
        const element = document.createElement('div')
        element.className = 'board__component'
        layer.append(element)
        const root = createRoot(element)
        // A transition, so React renders the new component in slices between frames, not in one block.
        startTransition(() => root.render(render(id)))
        roots.set(id, { root, element })
        ids.add(id)
        left--
      }
      arrange(layer, order, roots)
      return waiting
    },
    clear() {
      for (const id of roots.keys()) unmount(id)
    },
  }
}
