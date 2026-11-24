// The board's zoom, as the terminal views read it (#184). While the view pans or zooms a terminal
// scales with the world; once the view settles it sets `fontSize = base × zoom` and counter-scales,
// so xterm.js sees an unscaled page (its mouse mapping and text rendering break under CSS scale).
import { createContext } from 'react'

export type ViewZoom = { scale: number; settled: boolean }

export type ZoomStore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => ViewZoom
  set: (zoom: ViewZoom) => void
}

export function createZoomStore(initial: ViewZoom = { scale: 1, settled: true }): ZoomStore {
  let zoom = initial
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => zoom,
    set: (next) => {
      if (next.scale === zoom.scale && next.settled === zoom.settled) return
      zoom = next
      listeners.forEach((listener) => listener())
    },
  }
}

/** The open board's zoom. Outside a board (stories, tests) it stays at 100%, settled. */
export const ZoomContext = createContext<ZoomStore>(createZoomStore())
