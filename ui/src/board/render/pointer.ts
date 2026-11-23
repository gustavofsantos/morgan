// What the pointer is over, for the upper canvas, and clicks on connections drawn on the canvas.
// Listens on the board element before the gesture router (registered first), so a click or
// double-click on a connection selects it and goes no further.
import type { ActorRefFrom } from 'xstate'
import { HANDLE_CURSORS, handleAt, type Box } from '../interaction/transform'
import type { OpenBoard } from '../openBoard'
import { screenToWorld, type viewportMachine } from '../viewport'
import { hoveredItem } from './connectorHit'
import { edgeAtPoint, edgeIdAt } from './hit'
import type { Point } from './paintScene'

export type PointerDeps = {
  actor: ActorRefFrom<typeof viewportMachine>
  board: OpenBoard
  /** Selects a connection; `edit` opens its label editor. */
  selectEdge: (id: string, edit: boolean) => void
  /** Asks for a repaint of the upper canvas. */
  changed: () => void
  /** The item showing transform handles, if any. */
  handles: () => { id: string; box: Box } | null
}

export type PointerState = {
  /** The pointer over open canvas, in board pixels; null over a component, chrome or outside. */
  hover: () => Point | null
  /** The connection line under the pointer, as its world polyline. */
  hoverEdge: () => readonly Point[] | null
  /** The item whose anchor dots show: the one the pointer is near (#156). */
  hoverItem: () => { id: string; box: Box } | null
  stop: () => void
}

const OVER_SOMETHING = '[data-board-chrome], [data-node-id], [data-edge-chip]'

export function trackPointer(host: HTMLElement, deps: PointerDeps): PointerState {
  let hover: Point | null = null
  let hoverEdge: readonly Point[] | null = null
  let hoverItem: { id: string; box: Box } | null = null
  const local = (event: MouseEvent) => {
    const rect = host.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const world = (event: MouseEvent) => {
    const { x, y } = local(event)
    return screenToWorld(deps.actor.getSnapshot().context.view, x, y)
  }
  /** What the pointer is over: open canvas, a connection line, an item showing its anchor dots. */
  const track = (event: PointerEvent, scale: number) => {
    const touch = event.pointerType === 'touch'
    const target = event.target instanceof Element ? event.target : null
    hover = target?.closest(OVER_SOMETHING) || touch ? null : local(event)
    hoverEdge = hover ? (edgeAtPoint(deps.board, world(event), scale)?.line ?? null) : null
    hoverItem = target?.closest('[data-board-chrome]') || touch ? null : (hoveredItem(deps.board, world(event), scale) ?? null)
  }
  const onMove = (event: PointerEvent) => {
    const scale = deps.actor.getSnapshot().context.view.scale
    track(event, scale)
    const target = deps.handles()
    const handle = target && event.pointerType !== 'touch' ? handleAt(target.box, world(event), scale) : undefined
    // The cursor a handle shows (board.css); kept through the resize, which captures the pointer.
    if (handle) host.dataset.handle = HANDLE_CURSORS[handle]
    else if (!host.hasPointerCapture(event.pointerId)) delete host.dataset.handle
    deps.changed()
  }
  const onLeave = () => {
    delete host.dataset.handle
    hover = null
    hoverEdge = null
    hoverItem = null
    deps.changed()
  }
  const onEdgeClick = (event: MouseEvent) => {
    const { tool, view } = deps.actor.getSnapshot().context
    if (tool !== 'pointer' || !(event.target instanceof Element)) return
    const id = edgeIdAt(event.target, world(event), { board: deps.board, scale: view.scale })
    if (!id || event.target.closest('[data-edge-chip]')) return
    event.stopImmediatePropagation()
    deps.selectEdge(id, event.type === 'dblclick')
  }
  host.addEventListener('pointermove', onMove)
  host.addEventListener('pointerleave', onLeave)
  host.addEventListener('click', onEdgeClick)
  host.addEventListener('dblclick', onEdgeClick)
  return {
    hover: () => hover,
    hoverEdge: () => hoverEdge,
    hoverItem: () => hoverItem,
    stop() {
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', onLeave)
      host.removeEventListener('click', onEdgeClick)
      host.removeEventListener('dblclick', onEdgeClick)
    },
  }
}
