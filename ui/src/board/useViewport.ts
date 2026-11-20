import { useActorRef } from '@xstate/react'
import { useEffect, useRef } from 'react'
import type { ActorRefFrom } from 'xstate'
import { readNodes } from './model'
import type { BoardReplicas } from './replicas'
import type { selectionMachine } from './selection'
import { screenToWorld, viewportMachine, type Tool } from './viewport'

const INITIAL_VIEW = { x: 120, y: 120, scale: 1 }
const GRID = 24
const LINE_HEIGHT = 16
const TOOL_KEYS: Record<string, Tool> = { v: 'pointer', h: 'hand', d: 'doc', n: 'postit' }
const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * Routes board gestures and paints their intermediate positions directly to the DOM.
 */
export function useViewport(selection: ActorRefFrom<typeof selectionMachine>, replicas: BoardReplicas) {
  const actor = useActorRef(viewportMachine, { input: { view: INITIAL_VIEW } })
  const boardRef = useRef<HTMLElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const marqueeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const board = boardRef.current
    const world = worldRef.current
    const marquee = marqueeRef.current
    if (!board || !world || !marquee) return

    let capture: { id: number; element: Element } | null = null
    let canPlaceNode = true

    let frame = 0
    let paintedView: ReturnType<typeof actor.getSnapshot>['context']['view'] | null = null
    const paintViewport = () => {
      const snapshot = actor.getSnapshot()
      const view = snapshot.context.view
      if (view !== paintedView) {
        const { x, y, scale } = view
        world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
        const grid = GRID * scale
        board.style.backgroundSize = `${grid}px ${grid}px`
        board.style.backgroundPosition = `${x}px ${y}px`
        paintedView = view
      }
      const panning = snapshot.matches({ gesture: 'panning' })
      const cursor = panning ? 'grabbing' : snapshot.context.tool === 'hand' || snapshot.context.spaceHeld ? 'grab' : ''
      if (board.dataset.cursor !== cursor) board.dataset.cursor = cursor
    }
    const paintSelection = () => {
      const snapshot = selection.getSnapshot()
      const dragging = snapshot.matches('dragging')
      if (dragging) {
        const { x, y } = snapshot.context.offset
        world.style.setProperty('--selection-x', `${x}px`)
        world.style.setProperty('--selection-y', `${y}px`)
      }
      world.toggleAttribute('data-dragging', dragging)
      const bounds = snapshot.context.marquee?.bounds
      marquee.hidden = !bounds
      if (bounds) {
        marquee.style.transform = `translate(${bounds.x}px, ${bounds.y}px)`
        marquee.style.width = `${bounds.w}px`
        marquee.style.height = `${bounds.h}px`
      }
    }
    paintViewport()
    const schedulePaint = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        paintViewport()
        paintSelection()
      })
    }
    const viewportSubscription = actor.subscribe(schedulePaint)
    const selectionSubscription = selection.subscribe(schedulePaint)

    const local = (event: { clientX: number; clientY: number }) => {
      const rect = board.getBoundingClientRect()
      return { px: event.clientX - rect.left, py: event.clientY - rect.top }
    }
    const selectionPoint = ({ px, py }: ReturnType<typeof local>) => ({
      screen: { x: px, y: py },
      world: screenToWorld(actor.getSnapshot().context.view, px, py),
    })
    const onWheel = (event: WheelEvent) => {
      event.preventDefault() // keep the webview from zooming the page
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_HEIGHT : 1
      actor.send({ type: 'WHEEL', dx: event.deltaX * unit, dy: event.deltaY * unit, zoom: event.ctrlKey || event.metaKey, ...local(event) })
    }
    const onPointerDown = (event: PointerEvent) => {
      // Toolbar and chips are app chrome, not canvas: their clicks must not start a pan.
      if (capture || !(event.target instanceof Element) || event.target.closest('[data-board-chrome]')) return
      const node = event.target.closest<HTMLElement>('[data-node-id]')
      const position = local(event)
      const { tool, spaceHeld } = actor.getSnapshot().context
      const selecting = tool === 'pointer' && !spaceHeld && event.button === 0
      actor.send({
        type: 'POINTER_DOWN',
        button: event.button,
        shift: event.shiftKey,
        target: node ? 'node' : 'canvas',
        ...position,
      })
      if (selecting) {
        const point = selectionPoint(position)
        if (node?.dataset.nodeId) {
          selection.send({ type: 'PRESS_NODE', point, id: node.dataset.nodeId, shift: event.shiftKey })
        } else {
          const nodes = event.shiftKey ? readNodes(replicas.snapshot().doc) : undefined
          selection.send({ type: 'PRESS_CANVAS', point, nodes })
        }
      }
      const panning = actor.getSnapshot().matches({ gesture: 'panning' })
      canPlaceNode = !panning && !selecting && event.button === 0
      if (!panning && !selecting) return

      // Capture on the pressed node descendant to preserve its native click and double-click targets.
      const element = selecting && node ? event.target : board
      capture = { id: event.pointerId, element }
      element.setPointerCapture(event.pointerId)
      if (panning) event.preventDefault()
    }
    const onClick = (event: MouseEvent) => {
      if (!canPlaceNode || !(event.target instanceof Element)
        || event.target.closest('[data-board-chrome], [data-node-id]')) return
      actor.send({ type: 'CANVAS_CLICK', ...local(event) })
    }
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== capture?.id) return
      const position = local(event)
      selection.send({ type: 'MOVE', point: selectionPoint(position) })
      actor.send({ type: 'POINTER_MOVE', ...position })
    }
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== capture?.id) return
      capture = null // The browser releases capture after pointerup.
      selection.send({ type: 'RELEASE', point: selectionPoint(local(event)) })
      actor.send({ type: 'POINTER_UP' })
    }
    const cancelGesture = () => {
      const previous = capture
      capture = null
      if (previous?.element.hasPointerCapture(previous.id)) previous.element.releasePointerCapture(previous.id)
      selection.send({ type: 'CANCEL' })
      actor.send({ type: 'POINTER_CANCEL' })
    }
    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId === capture?.id) cancelGesture()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Escape') {
        cancelGesture()
        actor.send({ type: 'ESCAPE' })
      }
      const direction = ARROWS[event.key]
      const { ids, editingId } = selection.getSnapshot().context
      if (direction && ids.length && !editingId) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        selection.send({ type: 'NUDGE', delta: { x: direction.x * step, y: direction.y * step } })
        return
      }
      if (event.code === 'Space') {
        if (event.target instanceof Element && event.target.closest('button, a')) return
        event.preventDefault()
        if (!event.repeat) actor.send({ type: 'SPACE_DOWN' })
        return
      }
      const tool = TOOL_KEYS[event.key.toLowerCase()]
      if (tool) actor.send({ type: 'SELECT_TOOL', tool })
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') actor.send({ type: 'SPACE_UP' })
    }
    const onBlur = () => {
      actor.send({ type: 'SPACE_UP' })
      cancelGesture()
    }

    board.addEventListener('wheel', onWheel, { passive: false })
    board.addEventListener('click', onClick)
    board.addEventListener('pointerdown', onPointerDown)
    board.addEventListener('pointermove', onPointerMove)
    board.addEventListener('pointerup', onPointerUp)
    board.addEventListener('pointercancel', onPointerCancel)
    board.addEventListener('lostpointercapture', onPointerCancel)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      viewportSubscription.unsubscribe()
      selectionSubscription.unsubscribe()
      cancelAnimationFrame(frame)
      board.removeEventListener('wheel', onWheel)
      board.removeEventListener('click', onClick)
      board.removeEventListener('pointerdown', onPointerDown)
      board.removeEventListener('pointermove', onPointerMove)
      board.removeEventListener('pointerup', onPointerUp)
      board.removeEventListener('pointercancel', onPointerCancel)
      board.removeEventListener('lostpointercapture', onPointerCancel)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [actor, replicas, selection])

  return { actor, boardRef, worldRef, marqueeRef }
}
