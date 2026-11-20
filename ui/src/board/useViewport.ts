import { useActorRef } from '@xstate/react'
import { useEffect, useRef } from 'react'
import { viewportMachine, type PressTarget, type Tool } from './viewport'

const INITIAL_VIEW = { x: 120, y: 120, scale: 1 }
const GRID = 24
const LINE_HEIGHT = 16
const TOOL_KEYS: Record<string, Tool> = { v: 'pointer', h: 'hand', d: 'doc', n: 'postit' }

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

const pressTarget = (target: EventTarget | null): PressTarget =>
  target instanceof Element && target.closest('[data-node-id]') ? 'node' : 'canvas'

/**
 * Binds the viewport machine to the board element. View changes are written straight
 * to the DOM (world transform + grid) so pan and zoom never re-render React.
 */
export function useViewport() {
  const actor = useActorRef(viewportMachine, { input: { view: INITIAL_VIEW } })
  const boardRef = useRef<HTMLElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const board = boardRef.current
    const world = worldRef.current
    if (!board || !world) return

    let frame = 0
    const paint = () => {
      frame = 0
      const snapshot = actor.getSnapshot()
      const { x, y, scale } = snapshot.context.view
      world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
      const grid = GRID * scale
      board.style.backgroundSize = `${grid}px ${grid}px`
      board.style.backgroundPosition = `${x}px ${y}px`
      const panning = snapshot.matches({ gesture: 'panning' })
      board.dataset.cursor = panning ? 'grabbing' : snapshot.context.tool === 'hand' || snapshot.context.spaceHeld ? 'grab' : ''
    }
    paint()
    const subscription = actor.subscribe(() => {
      if (!frame) frame = requestAnimationFrame(paint)
    })

    const local = (event: { clientX: number; clientY: number }) => {
      const rect = board.getBoundingClientRect()
      return { px: event.clientX - rect.left, py: event.clientY - rect.top }
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault() // keep the webview from zooming the page
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_HEIGHT : 1
      actor.send({ type: 'WHEEL', dx: event.deltaX * unit, dy: event.deltaY * unit, zoom: event.ctrlKey || event.metaKey, ...local(event) })
    }
    const onPointerDown = (event: PointerEvent) => {
      // Toolbar and chips are app chrome, not canvas: their clicks must not start a pan.
      if (event.target instanceof Element && event.target.closest('[data-board-chrome]')) return
      actor.send({ type: 'POINTER_DOWN', button: event.button, target: pressTarget(event.target), ...local(event) })
      if (actor.getSnapshot().matches({ gesture: 'panning' })) {
        event.preventDefault()
        board.setPointerCapture(event.pointerId)
      }
    }
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('[data-board-chrome], [data-node-id]')) return
      actor.send({ type: 'CANVAS_CLICK', ...local(event) })
    }
    const onPointerMove = (event: PointerEvent) => actor.send({ type: 'POINTER_MOVE', ...local(event) })
    const onPointerUp = () => actor.send({ type: 'POINTER_UP' })
    const onPointerCancel = () => actor.send({ type: 'POINTER_CANCEL' })
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Escape') actor.send({ type: 'ESCAPE' })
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
      actor.send({ type: 'POINTER_CANCEL' })
    }

    board.addEventListener('wheel', onWheel, { passive: false })
    board.addEventListener('click', onClick)
    board.addEventListener('pointerdown', onPointerDown)
    board.addEventListener('pointermove', onPointerMove)
    board.addEventListener('pointerup', onPointerUp)
    board.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      subscription.unsubscribe()
      cancelAnimationFrame(frame)
      board.removeEventListener('wheel', onWheel)
      board.removeEventListener('click', onClick)
      board.removeEventListener('pointerdown', onPointerDown)
      board.removeEventListener('pointermove', onPointerMove)
      board.removeEventListener('pointerup', onPointerUp)
      board.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [actor])

  return { actor, boardRef, worldRef }
}
