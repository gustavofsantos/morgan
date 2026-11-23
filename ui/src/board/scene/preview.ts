// The scene's gesture preview (#152): where a drag or a resize shows items while the pointer moves.
// It updates every frame and is never written, never in history and never sent: on release the gesture
// commits one batch (`applyLocal`) and clears the preview. Record listeners and `board.view` do not
// hear it, so a drag of 200 items re-renders no React; the renderer, the selection frame and the
// label chips read it. The spatial index keeps the committed geometry.
import type { Unsubscribe } from './notify'

export type PreviewBox = { x: number; y: number; w: number; h: number }

export type ScenePreview = {
  /** Replaces the previewed items. */
  set(boxes: ReadonlyMap<string, PreviewBox>): void
  clear(): void
  /** The item's previewed box, if a gesture moves it. */
  get(id: string): PreviewBox | undefined
  has(id: string): boolean
  readonly size: number
  /** Runs after every set or clear. */
  subscribe(listener: () => void): Unsubscribe
}

const EMPTY: ReadonlyMap<string, PreviewBox> = new Map()

export function createPreview(): ScenePreview {
  let boxes = EMPTY
  const listeners = new Set<() => void>()
  const replace = (next: ReadonlyMap<string, PreviewBox>) => {
    if (next === boxes) return
    boxes = next
    for (const listener of listeners) listener()
  }
  return {
    set: (next) => replace(next.size === 0 ? EMPTY : next),
    clear: () => replace(EMPTY),
    get: (id) => boxes.get(id),
    has: (id) => boxes.has(id),
    get size() {
      return boxes.size
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
