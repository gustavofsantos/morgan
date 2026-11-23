// One canvas layer of the board: created inside the board element, sized to it at a pixel ratio, and
// never a pointer target.
export type CanvasLayer = {
  ctx: CanvasRenderingContext2D
  /** Sizes the backing store for `dpr`; false while the board has no size. */
  fit: (dpr: number) => boolean
  clear: () => void
  remove: () => void
}

/** `below` puts it under the DOM world (first child), otherwise above everything in the board. */
export function createCanvasLayer(host: HTMLElement, name: string, below: boolean): CanvasLayer | null {
  const canvas = document.createElement('canvas')
  canvas.className = `board__canvas board__canvas--${name}`
  canvas.setAttribute('aria-hidden', 'true')
  if (below) host.prepend(canvas)
  else host.querySelector('.board__world')?.after(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    return null
  }
  return {
    ctx,
    fit(dpr) {
      const width = Math.round(host.clientWidth * dpr)
      const height = Math.round(host.clientHeight * dpr)
      if (width === 0 || height === 0) return false
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      return true
    },
    clear() {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    },
    remove: () => canvas.remove(),
  }
}
