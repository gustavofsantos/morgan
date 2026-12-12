/** One ResizeObserver for every note on screen, so heights arrive in batches, not one event each. */
export interface Measurer {
  note: (element: HTMLElement | null) => (() => void) | undefined
  viewport: (element: HTMLElement | null) => (() => void) | undefined
}

interface Sinks { heights: (heights: Record<string, number>) => void; viewport: (size: { w: number; h: number }) => void }

export function createMeasurer(sinks: Sinks): Measurer {
  if (typeof ResizeObserver === 'undefined') return { note: () => undefined, viewport: () => undefined }
  const notes = new ResizeObserver((entries) => {
    const heights: Record<string, number> = {}
    for (const entry of entries) {
      const id = (entry.target as HTMLElement).dataset.note
      if (id != null) heights[id] = (entry.target as HTMLElement).offsetHeight
    }
    sinks.heights(heights)
  })
  const screen = new ResizeObserver(([entry]) => {
    sinks.viewport({ w: entry.contentRect.width, h: entry.contentRect.height })
  })
  const watch = (observer: ResizeObserver) => (element: HTMLElement | null) => {
    if (element == null) return undefined
    observer.observe(element)
    return () => observer.unobserve(element)
  }
  return { note: watch(notes), viewport: watch(screen) }
}
