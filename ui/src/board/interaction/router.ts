// The pointer router (#152): the one place that turns DOM pointer events into tool events. It
// hit-tests once per press (handle, item, connection, canvas), asks route.ts which tool takes it,
// captures the pointer, and feeds that tool the move and release. Imperative on purpose: pointer
// moves are a hot path, so the decisions live in pure rules and the tools are machines.
import { createActor } from 'xstate'
import type { Machines } from '../gestures'
import { hitAt, type Hit } from '../render/hit'
import { screenToWorld } from '../viewport'
import type { Keys, ToolEvent, ToolPoint } from './contract'
import { handleTarget, selectionFacts } from './handles'
import { routePress, type ToolName } from './route'
import { shapeTool } from './shapeTool'
import { textTool } from './textTool'
import { connectorTool } from './connectorTool'
import { handTool, nudgeFor, placeTool, pointerTool } from './tools'

const SECONDARY = 2

export type ToolRouter = {
  /** Cancels the gesture in progress, if any. */
  cancel: () => void
  /** A pointer gesture is in progress. */
  pressing: () => boolean
  /** The Hand tool is dragging (for the `grabbing` cursor). */
  panning: () => boolean
  /** Sends a key to the Pointer tool (arrow nudges); returns whether it took it. */
  key: (event: KeyboardEvent) => boolean
  /** Calls `listener` when a tool's state changes. */
  subscribe: (listener: () => void) => () => void
  stop: () => void
}

const keysOf = (event: { shiftKey: boolean; altKey: boolean }): Keys => ({ shift: event.shiftKey, alt: event.altKey })

/** One running machine per tool; the router feeds the one a press routes to. */
function startTools({ actor, selection, connections, board }: Machines) {
  return {
    pointer: createActor(pointerTool, { input: { selection, board } }).start(),
    hand: createActor(handTool, { input: { viewport: actor } }).start(),
    place: createActor(placeTool, { input: { viewport: actor } }).start(),
    connection: createActor(connectorTool, { input: { connections, selection, viewport: actor, board } }).start(),
    shape: createActor(shapeTool, { input: { viewport: actor } }).start(),
    text: createActor(textTool, { input: { viewport: actor } }).start(),
  }
}

/** Presses captured on their own element, to keep its native click and double-click: an item, a label chip. */
const keepsTarget = (name: ToolName, hit: Hit) =>
  ((name === 'pointer' || name === 'connection') && hit.kind === 'node') || (hit.kind === 'connector' && hit.part === 'label')

export function bindTools(host: HTMLElement, machines: Machines): ToolRouter {
  const { actor, selection, board } = machines
  const tools = startTools(machines)
  const send = (name: ToolName, event: ToolEvent) => tools[name].send(event)
  let active: { name: ToolName; pointerId: number; element: Element } | null = null

  const pointAt = (event: { clientX: number; clientY: number }): ToolPoint => {
    const rect = host.getBoundingClientRect()
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    return { screen, world: screenToWorld(actor.getSnapshot().context.view, screen.x, screen.y) }
  }
  const hitFor = (target: Element, world: ToolPoint['world']): Hit => {
    const { view, tool } = actor.getSnapshot().context
    return hitAt({
      board, target, point: world, scale: view.scale,
      handles: handleTarget(board.view.getSnapshot(), selectionFacts(actor, selection, board)),
      connector: tool === 'pointer' ? machines.connections.getSnapshot().context.selectedId : null,
      anchors: tool === 'pointer' || tool === 'connection',
    })
  }

  const onPointerDown = (event: PointerEvent) => {
    // Toolbar and chips are app chrome, not canvas: their presses go to no tool.
    if (active || !(event.target instanceof Element) || event.target.closest('[data-board-chrome]')) return
    const at = pointAt(event)
    const hit = hitFor(event.target, at.world)
    const { tool, spaceHeld } = actor.getSnapshot().context
    // A right-press on an item selects it, so the context menu acts on what it points at.
    if (event.button === SECONDARY && hit.kind === 'node' && !spaceHeld) {
      selection.send({ type: 'PRESS_NODE', point: at, id: hit.id, shift: false })
      selection.send({ type: 'RELEASE', point: at })
    }
    const name = routePress({ tool, hit, button: event.button, spaceHeld })
    if (!name) return
    send(name, { type: 'tool.down', at, hit, keys: keysOf(event) })
    // Capture on the pressed item's element to keep its native click and double-click targets.
    const element = keepsTarget(name, hit) ? event.target : host
    active = { name, pointerId: event.pointerId, element }
    element.setPointerCapture(event.pointerId)
    if (name === 'hand') event.preventDefault()
  }
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== active?.pointerId) return
    send(active.name, { type: 'tool.move', at: pointAt(event), keys: keysOf(event) })
  }
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== active?.pointerId) return
    const { name } = active
    active = null // The browser releases capture after pointerup.
    const at = pointAt(event)
    const target = document.elementFromPoint(event.clientX, event.clientY) ?? host
    send(name, { type: 'tool.up', at, hit: hitFor(target, at.world), keys: keysOf(event) })
  }
  const cancel = () => {
    const previous = active
    active = null
    if (previous?.element.hasPointerCapture(previous.pointerId)) previous.element.releasePointerCapture(previous.pointerId)
    for (const name of Object.keys(tools) as ToolName[]) send(name, { type: 'tool.cancel' })
  }
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === active?.pointerId) cancel()
  }
  const key = (event: KeyboardEvent) => {
    const { ids, editingId } = selection.getSnapshot().context
    if (!nudgeFor(event.key, event.shiftKey) || ids.length === 0 || editingId) return false
    send('pointer', { type: 'tool.key', key: event.key, keys: keysOf(event) })
    return true
  }

  const events = { pointerdown: onPointerDown, pointermove: onPointerMove, pointerup: onPointerUp, pointercancel: onPointerCancel, lostpointercapture: onPointerCancel }
  for (const [type, listener] of Object.entries(events)) host.addEventListener(type, listener as EventListener)
  return {
    cancel,
    pressing: () => active !== null,
    panning: () => tools.hand.getSnapshot().matches('panning'),
    key,
    subscribe: (listener) => {
      const subscription = tools.hand.subscribe(listener)
      return () => subscription.unsubscribe()
    },
    stop: () => {
      for (const [type, listener] of Object.entries(events)) host.removeEventListener(type, listener as EventListener)
      for (const tool of Object.values(tools)) tool.stop()
    },
  }
}
