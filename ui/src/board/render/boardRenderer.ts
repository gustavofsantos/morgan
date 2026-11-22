// The board's canvas layer (#151). Plain TypeScript, no React: it listens to the viewport, the selection
// and the scene, and once per animation frame (only when something changed) it
// - recomputes which components the DOM mounts (`VisibleNodes`), and
// - below the level-of-detail scale, paints every component and connection on the canvas.
// While the view moves the canvas renders at device pixel ratio 1; it redraws sharp once the view has
// been still for `SETTLE_MS` (spike #138: higher ratios are presentation-bound on the software path).
import type { ActorRefFrom } from 'xstate'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import { isOverview, SETTLE_MS } from './lod'
import { clearCanvas, paintOverview } from './paintOverview'
import { readTheme, type Theme } from './theme'
import { createVisibleNodes, type View, type VisibleNodes } from './visibleNodes'

export type RendererDeps = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  board: OpenBoard
  visible: VisibleNodes
}

type CanvasState = { ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement; theme: Theme }

function createCanvas(host: HTMLElement): CanvasState | null {
  const canvas = document.createElement('canvas')
  canvas.className = 'board__canvas'
  canvas.setAttribute('aria-hidden', 'true')
  host.prepend(canvas)
  const ctx = canvas.getContext('2d')
  return ctx ? { ctx, canvas, theme: readTheme(host) } : null
}

/** Sizes the backing store for `dpr`; returns false when the host has no size yet. */
function fit(state: CanvasState, host: HTMLElement, dpr: number): boolean {
  const width = Math.round(host.clientWidth * dpr)
  const height = Math.round(host.clientHeight * dpr)
  if (width === 0 || height === 0) return false
  if (state.canvas.width !== width) state.canvas.width = width
  if (state.canvas.height !== height) state.canvas.height = height
  return true
}

/** The viewport in world units, for culling. */
function worldRect(view: View, host: HTMLElement) {
  return { x: -view.x / view.scale, y: -view.y / view.scale, w: host.clientWidth / view.scale, h: host.clientHeight / view.scale }
}

function selectionOf(selection: RendererDeps['selection']) {
  const snapshot = selection.getSnapshot()
  const { marquee, ids, offset } = snapshot.context
  return { selected: new Set(marquee?.ids ?? ids), drag: snapshot.matches('dragging') ? offset : null }
}

/** Mounts the canvas inside `host` (the `.board` element) and keeps it painted. Returns the cleanup. */
export function mountBoardRenderer(host: HTMLElement, deps: RendererDeps): () => void {
  const state = createCanvas(host)
  let frame = 0
  let settle = 0
  let lastView: View | null = null
  let movedAt = 0
  let painted = false

  const paint = (now: number) => {
    const view = deps.actor.getSnapshot().context.view
    if (view !== lastView) movedAt = now
    lastView = view
    deps.visible.update()
    const overview = isOverview(view.scale)
    host.toggleAttribute('data-overview', overview)
    if (!state) return
    if (!overview) {
      if (painted) clearCanvas(state.ctx)
      painted = false
      return
    }
    const moving = now - movedAt < SETTLE_MS
    const dpr = moving ? 1 : window.devicePixelRatio || 1
    if (!fit(state, host, dpr)) return
    const { nodes, edges } = deps.board.view.getSnapshot()
    const inView = new Set(deps.board.scene.query.queryRect(worldRect(view, host)))
    paintOverview(state.ctx, { view, dpr, nodes, edges, inView, theme: state.theme, ...selectionOf(deps.selection) })
    painted = true
    window.clearTimeout(settle)
    if (moving) settle = window.setTimeout(schedule, SETTLE_MS)
  }
  function schedule() {
    if (frame) return
    frame = requestAnimationFrame((now) => {
      frame = 0
      paint(now)
    })
  }
  const onTheme = () => {
    if (state) state.theme = readTheme(host)
    schedule()
  }
  const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
  scheme?.addEventListener('change', onTheme)
  window.addEventListener('resize', schedule)
  const stops = [
    deps.actor.subscribe(schedule),
    deps.selection.subscribe(schedule),
    { unsubscribe: deps.board.view.subscribe(schedule) },
  ]
  schedule()
  return () => {
    stops.forEach((stop) => stop.unsubscribe())
    scheme?.removeEventListener('change', onTheme)
    window.removeEventListener('resize', schedule)
    cancelAnimationFrame(frame)
    window.clearTimeout(settle)
    state?.canvas.remove()
    host.removeAttribute('data-overview')
  }
}

/** The renderer of one open board: its visible-set store, and `mount` for the board element. */
export function createBoardRenderer({ actor, selection, board }: Omit<RendererDeps, 'visible'>) {
  let host: HTMLElement | null = null
  const visible = createVisibleNodes({
    view: () => actor.getSnapshot().context.view,
    size: () => ({ width: host?.clientWidth ?? 0, height: host?.clientHeight ?? 0 }),
    query: board.scene.query,
    // The component being edited stays mounted wherever the view goes (its input has focus).
    pinned: () => {
      const { editingId } = selection.getSnapshot().context
      return editingId ? [editingId] : []
    },
  })
  const mount = (element: HTMLElement) => {
    host = element
    const stop = mountBoardRenderer(element, { actor, selection, board, visible })
    return () => {
      stop()
      host = null
    }
  }
  return { visible, mount }
}
