// The board's renderer (#151). Plain TypeScript, no React. Once per animation frame, and only when
// something changed, it
// - decides which components are live DOM (`visibleNodes`) and mounts or unmounts their roots
//   (`overlay`, a few per frame),
// - paints the lower canvas: connections, and previews of the components that are not mounted (all of
//   them below the level-of-detail scale),
// - paints the upper canvas: marquee, placement preview, hovered connection.
// While the view moves the canvases render at device pixel ratio 1 and redraw sharp once it has been
// still for `SETTLE_MS` (spike #138: higher ratios are presentation-bound on the software path).
import type { ActorRefFrom } from 'xstate'
import type { connectionsMachine } from '../connections'
import type { BoardLocator } from '../locate'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import { handleTarget, selectionFacts, selectionFrame } from '../interaction/handles'
import type { viewportMachine } from '../viewport'
import { createBoardServices } from './boardServices'
import { createCanvasLayer, type CanvasLayer } from './canvasLayer'
import { isOverview, SETTLE_MS } from './lod'
import { createOverlay, type Overlay } from './overlay'
import { overlayElement } from './OverlayNode'
import { paintChrome } from './paintChrome'
import { paintScene } from './paintScene'
import { trackPointer, type PointerState } from './pointer'
import { readTheme } from './theme'
import { toolPreview } from './toolPreview'
import { createVisibleNodes, type View } from './visibleNodes'

export type RendererDeps = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  connections: ActorRefFrom<typeof connectionsMachine>
  board: OpenBoard
}

export type MountExtras = {
  selectEdge: (id: string, edit: boolean) => void
  locator: BoardLocator
}

/** New component roots per frame; the canvas previews the rest until their turn. */
const MOUNT_BUDGET = 2

/** Everything at once without a size; nothing while the view moves (the canvas previews new components meanwhile, spike #138); a few per frame once it settles. */
function mountBudget(all: boolean, moving: boolean): number {
  if (all) return Infinity
  return moving ? 0 : MOUNT_BUDGET
}

type Layers = { lower: CanvasLayer | null; upper: CanvasLayer | null }

/** The viewport in world units, for culling. */
function worldRect(view: View, host: HTMLElement) {
  return { x: -view.x / view.scale, y: -view.y / view.scale, w: host.clientWidth / view.scale, h: host.clientHeight / view.scale }
}

function previewsOf(inView: ReadonlySet<string>, overlay: Overlay): Set<string> {
  const mounted = overlay.mounted()
  const previews = new Set<string>()
  for (const id of inView) if (!mounted.has(id)) previews.add(id)
  return previews
}

function paintLower(layer: CanvasLayer, deps: RendererDeps, at: { host: HTMLElement; overlay: Overlay; dpr: number }) {
  if (!layer.fit(at.dpr)) return
  const view = deps.actor.getSnapshot().context.view
  const { nodes, edges, shapes } = deps.board.view.getSnapshot()
  const inView = new Set(deps.board.scene.query.queryRect(worldRect(view, at.host)))
  const selection = deps.selection.getSnapshot()
  const { marquee, ids, editingId } = selection.context
  const { selectedId, draft } = deps.connections.getSnapshot().context
  paintScene(layer.ctx, {
    view, dpr: at.dpr, nodes, shapes, edges, inView, previews: previewsOf(inView, at.overlay),
    selected: new Set(marquee?.ids ?? ids), editing: editingId, selectedEdge: selectedId, preview: (id) => deps.board.scene.preview.get(id),
    draft, theme: readTheme(at.host),
  })
}

function paintUpper(layer: CanvasLayer, deps: RendererDeps, at: { host: HTMLElement; pointer: PointerState; dpr: number }) {
  if (!layer.fit(at.dpr)) return
  const facts = deps.actor.getSnapshot().context
  const { view, tool } = facts
  const { ghost, outline } = toolPreview(facts, at.pointer.hover())
  const marquee = deps.selection.getSnapshot().context.marquee?.bounds ?? null
  const hoverEdge = tool === 'pointer' ? at.pointer.hoverEdge() : null
  const selection = selectionFrame(deps.board.view.getSnapshot(), selectionFacts(deps.actor, deps.selection, deps.board))
  paintChrome(layer.ctx, { view, dpr: at.dpr, theme: readTheme(at.host), marquee, ghost, hoverEdge, selection, outline })
}

/** Mounts the renderer on the `.board` element; returns the cleanup. */
function mountRenderer(host: HTMLElement, deps: RendererDeps, extras: MountExtras): () => void {
  const world = host.querySelector<HTMLElement>('.board__world') ?? host
  const layer = document.createElement('div')
  layer.className = 'board__overlay'
  world.append(layer)
  const services = createBoardServices(deps.board.view)
  services.start()
  const overlay = createOverlay(layer, (id) => overlayElement(id, { board: deps.board, selection: deps.selection, services, locator: extras.locator }))
  const layers: Layers = { lower: createCanvasLayer(host, 'scene', true), upper: createCanvasLayer(host, 'chrome', false) }
  const visible = createVisibleNodes({
    view: () => deps.actor.getSnapshot().context.view,
    size: () => ({ width: host.clientWidth, height: host.clientHeight }),
    query: deps.board.scene.query,
    // The component being edited stays mounted wherever the view goes (its input has focus).
    pinned: () => {
      const { editingId } = deps.selection.getSnapshot().context
      return editingId ? [editingId] : []
    },
  })
  let frame = 0
  let settle = 0
  let lastView: View | null = null
  let movedAt = 0
  const paint = (now: number) => {
    const view = deps.actor.getSnapshot().context.view
    // The view the board opens with is not movement: its components mount right away.
    if (lastView && view !== lastView) movedAt = now
    lastView = view
    visible.update()
    const shown = visible.getSnapshot()
    host.toggleAttribute('data-overview', isOverview(view.scale))
    const order = deps.board.view.getSnapshot().nodes.flatMap((node) => (shown.all || shown.ids.has(node.id) ? node.id : []))
    const moving = now - movedAt < SETTLE_MS
    const budget = mountBudget(shown.all, moving)
    const waiting = overlay.sync(order, { budget, keep: moving && !shown.overview })
    const dpr = moving ? 1 : window.devicePixelRatio || 1
    if (layers.lower) paintLower(layers.lower, deps, { host, overlay, dpr })
    if (layers.upper) paintUpper(layers.upper, deps, { host, pointer, dpr })
    window.clearTimeout(settle)
    if (waiting) schedule()
    else if (moving) settle = window.setTimeout(schedule, SETTLE_MS)
  }
  function schedule() {
    // Without a size (tests, first layout) everything mounts at once, right away.
    if (host.clientWidth === 0) return paint(performance.now())
    if (frame) return
    frame = requestAnimationFrame((now) => {
      frame = 0
      paint(now)
    })
  }
  const pointer = trackPointer(host, {
    actor: deps.actor, board: deps.board, selectEdge: extras.selectEdge, changed: schedule,
    handles: () => handleTarget(deps.board.view.getSnapshot(), selectionFacts(deps.actor, deps.selection, deps.board)),
  })
  window.addEventListener('resize', schedule)
  const stops = [deps.actor.subscribe(schedule), deps.selection.subscribe(schedule), deps.connections.subscribe(schedule), { unsubscribe: deps.board.view.subscribe(schedule) }, { unsubscribe: deps.board.scene.preview.subscribe(schedule) }]
  schedule()
  return () => {
    stops.forEach((stop) => stop.unsubscribe())
    pointer.stop()
    window.removeEventListener('resize', schedule)
    cancelAnimationFrame(frame)
    window.clearTimeout(settle)
    overlay.clear()
    services.stop()
    layers.lower?.remove()
    layers.upper?.remove()
    layer.remove()
    host.removeAttribute('data-overview')
    delete host.dataset.handle
  }
}

/** The renderer of one open board; `mount` binds it to the board element. */
export function createBoardRenderer(deps: RendererDeps) {
  return { mount: (host: HTMLElement, extras: MountExtras) => mountRenderer(host, deps, extras) }
}
