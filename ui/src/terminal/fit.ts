// Fitting the screen to the node at any zoom (#187). The grid never changes with zoom, the font does,
// and xterm.js snaps a cell to whole device pixels: 91 columns at 6 px are 546 px whether the node
// needs 514 or 580. So the drawn screen jumps between too wide (the right columns are cut off) and too
// narrow. After each font or grid change the screen is scaled by what is left over, so it fills the
// node exactly, and mouse events over it are scaled back, so clicks and selections land on the cell
// under the pointer (xterm.js maps the pointer with an unscaled cell size).

export type Size = { w: number; h: number }

export type Scale = { x: number; y: number }

/**
 * The scale along one axis that makes `actual` fill `box`. A gap smaller than one `cell` is the
 * grid's own slack (it is there at 100% too) and stays: scaling the text by a hair would only blur
 * it. Spilling over is always scaled back. 1 when a size is unknown.
 */
export function axisScale(box: number, actual: number, cell: number): number {
  if (box <= 0 || actual <= 0) return 1
  if (actual <= box && box - actual < cell) return 1
  return box / actual
}

/** Both axes: each one fills on its own, so the grid lines up with the node's edges. */
export function residualScale(box: Size, actual: Size, cell: Size): Scale {
  return { x: axisScale(box.w, actual.w, cell.w), y: axisScale(box.h, actual.h, cell.h) }
}

/** A point under a screen scaled by `scale` from `origin`, as xterm.js would see it unscaled. */
export function unscaledPoint(point: { x: number; y: number }, origin: { x: number; y: number }, scale: Scale) {
  return { x: origin.x + (point.x - origin.x) / scale.x, y: origin.y + (point.y - origin.y) / scale.y }
}

const MOUSE = ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel'] as const

export type Fit = {
  /** Measures and scales once the renderer has laid out the new size (next frame). */
  schedule: () => void
  /** The current leftover scale. */
  scale: () => Scale
  dispose: () => void
}

/**
 * Scales `term` (xterm.js's root element) to fill `host`. Mouse events over it, or during a drag
 * that started on it (xterm.js follows those on the document), get their client point unscaled.
 */
export function createFit(host: HTMLElement, term: () => HTMLElement | undefined, grid: () => { cols: number; rows: number }): Fit {
  let scale: Scale = { x: 1, y: 1 }
  let dragging = false
  let frame = 0
  const apply = () => {
    frame = 0
    const root = term()
    const screen = root?.querySelector<HTMLElement>('.xterm-screen')
    if (!root || !screen) return
    const { cols, rows } = grid()
    const actual = { w: screen.offsetWidth, h: screen.offsetHeight }
    scale = residualScale({ w: host.clientWidth, h: host.clientHeight }, actual, { w: actual.w / Math.max(cols, 1), h: actual.h / Math.max(rows, 1) })
    root.style.transformOrigin = '0 0'
    root.style.transform = scale.x === 1 && scale.y === 1 ? '' : `scale(${scale.x}, ${scale.y})`
  }
  const correct = (event: Event) => {
    const root = term()
    if (!root || !(event instanceof MouseEvent)) return
    const inside = event.target instanceof Node && root.contains(event.target)
    if (event.type === 'mousedown' && inside) dragging = true
    if ((scale.x !== 1 || scale.y !== 1) && (inside || dragging)) {
      const box = (root.querySelector('.xterm-screen') ?? root).getBoundingClientRect()
      const point = unscaledPoint({ x: event.clientX, y: event.clientY }, { x: box.left, y: box.top }, scale)
      Object.defineProperty(event, 'clientX', { configurable: true, value: point.x })
      Object.defineProperty(event, 'clientY', { configurable: true, value: point.y })
    }
    if (event.type === 'mouseup') dragging = false
  }
  MOUSE.forEach((type) => window.addEventListener(type, correct, { capture: true }))
  return {
    schedule: () => {
      if (!frame) frame = requestAnimationFrame(apply)
    },
    scale: () => scale,
    dispose: () => {
      if (frame) cancelAnimationFrame(frame)
      MOUSE.forEach((type) => window.removeEventListener(type, correct, { capture: true }))
    },
  }
}
