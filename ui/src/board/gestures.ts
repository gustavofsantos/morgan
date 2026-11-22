import type { ActorRefFrom } from 'xstate'
import { connectionPainter } from './connectionPreview'
import type { connectionsMachine } from './connections'
import { NODE_SIZES } from './model'
import type { OpenBoard } from './openBoard'
import type { removalToastMachine } from './removalToast'
import type { selectionMachine } from './selection'
import { isCreationTool, screenToWorld, type viewportMachine, type Tool } from './viewport'

export const INITIAL_VIEW = { x: 120, y: 120, scale: 1 }
const GRID = 24
const LINE_HEIGHT = 16
const TOOL_KEYS: Record<string, Tool> = { v: 'pointer', h: 'hand', d: 'doc', c: 'connection', n: 'postit', s: 'session' }
const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

export type Machines = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  connections: ActorRefFrom<typeof connectionsMachine>
  /** The open board: its scene store (records), content replicas and view. */
  board: OpenBoard
  /** The undo toast and ⌘Z memory for removals. */
  removals: ActorRefFrom<typeof removalToastMachine>
}

/** Routes board gestures and paints their intermediate positions directly to the DOM. Returns the cleanup. */
export function bindViewport(board: HTMLElement, { actor, selection, connections, board: open }: Machines): () => void {
  const world = board.querySelector<HTMLElement>('.board__world')
  const ghost = board.querySelector<HTMLElement>('.board__ghost')
  const marquee = board.querySelector<HTMLElement>('.board__marquee')
  if (!world || !marquee) return () => {}

  const paintConnections = connectionPainter(world)
  let capture: { id: number; element: Element } | null = null
  let canPlaceNode = true
  let resizedId: string | undefined
  let resizedNode: HTMLElement | null = null

  /** Where the pointer is over open canvas, in board pixels; null over a node, chrome or outside. */
  let hover: { px: number; py: number } | null = null
  // The placement preview: the node a click would create, at the size and spot it would get.
  const paintGhost = () => {
    if (!ghost) return
    const { tool, view, spaceHeld } = actor.getSnapshot().context
    const kind = isCreationTool(tool) ? tool : null
    ghost.hidden = !kind || !hover || spaceHeld
    if (ghost.hidden || !kind || !hover) return
    const { w, h } = NODE_SIZES[kind].minimized
    ghost.dataset.kind = kind
    ghost.style.transform = `translate(${hover.px}px, ${hover.py}px)`
    ghost.style.width = `${w * view.scale}px`
    ghost.style.height = `${h * view.scale}px`
  }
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
    const { tool, spaceHeld } = snapshot.context
    const cursor = panning ? 'grabbing' : tool === 'hand' || spaceHeld ? 'grab' : (tool === 'connection' || tool === 'comment') ? 'crosshair' : ''
    if (board.dataset.cursor !== cursor) board.dataset.cursor = cursor
    if (board.dataset.tool !== snapshot.context.tool) board.dataset.tool = snapshot.context.tool
    paintGhost()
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
    const resize = snapshot.context.resizePreview
    if (resizedId !== resize?.id) {
      resizedNode?.style.removeProperty('--node-preview-w')
      resizedNode?.style.removeProperty('--node-preview-h')
      resizedId = resize?.id
      resizedNode = resize ? world.querySelector(`[data-node-id="${CSS.escape(resize.id)}"]`) : null
    }
    if (resize && resizedNode) {
      resizedNode.style.setProperty('--node-preview-w', `${resize.w}px`)
      resizedNode.style.setProperty('--node-preview-h', `${resize.h}px`)
    }
    const bounds = snapshot.context.marquee?.bounds
    marquee.hidden = !bounds
    if (bounds) {
      marquee.style.transform = `translate(${bounds.x}px, ${bounds.y}px)`
      marquee.style.width = `${bounds.w}px`
      marquee.style.height = `${bounds.h}px`
    }
    const { ids, offset } = snapshot.context
    paintConnections(open.view.getSnapshot(), dragging ? { ids, offset } : null, resize, connections.getSnapshot().context.draft)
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
  const connectionSubscription = connections.subscribe(schedulePaint)

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = board.getBoundingClientRect()
    return { px: event.clientX - rect.left, py: event.clientY - rect.top }
  }
  const selectionPoint = ({ px, py }: ReturnType<typeof local>) => ({
    screen: { x: px, y: py },
    world: screenToWorld(actor.getSnapshot().context.view, px, py),
  })
  const onWheel = (event: WheelEvent) => {
    const zoom = event.ctrlKey || event.metaKey
    if (!zoom && event.target instanceof Element) {
      const text = event.target.closest<HTMLElement>('[data-node-scroll]')
      if (text && text.scrollHeight > text.clientHeight) return
    }
    event.preventDefault() // keep the webview from zooming the page
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_HEIGHT : 1
    actor.send({ type: 'WHEEL', dx: event.deltaX * unit, dy: event.deltaY * unit, zoom, ...local(event) })
  }
  const onPointerDown = (event: PointerEvent) => {
    // Toolbar and chips are app chrome, not canvas: their clicks must not start a pan.
    if (capture || !(event.target instanceof Element) || event.target.closest('[data-board-chrome]')) return
    const node = event.target.closest<HTMLElement>('[data-node-id]')
    const edge = event.target.closest('[data-edge-id], [data-edge-chip]')
    const position = local(event)
    const { tool, spaceHeld } = actor.getSnapshot().context
    const primary = !spaceHeld && event.button === 0
    const selecting = primary && tool === 'pointer' && !edge
    const nodeId = node?.dataset.nodeId
    const connecting = primary && tool === 'connection' && !!nodeId
    // A right-press on a node selects it, so the context menu acts on what it points at.
    if (event.button === 2 && nodeId && !spaceHeld) {
      const point = selectionPoint(position)
      selection.send({ type: 'PRESS_NODE', point, id: nodeId, shift: false })
      selection.send({ type: 'RELEASE', point })
    }
    actor.send({
      type: 'POINTER_DOWN',
      button: event.button,
      shift: event.shiftKey,
      target: node ? 'node' : edge ? 'connection' : 'canvas',
      ...position,
    })
    if (selecting) {
      const point = selectionPoint(position)
      if (node?.dataset.nodeId) {
        const handle = event.target.closest('[data-resize-handle]')
        const resize = handle ? open.view.getSnapshot().node(node.dataset.nodeId) : undefined
        if (resize) selection.send({ type: 'PRESS_RESIZE', point, node: resize })
        else selection.send({ type: 'PRESS_NODE', point, id: node.dataset.nodeId, shift: event.shiftKey })
      } else {
        const nodes = event.shiftKey ? open.view.getSnapshot().nodes : undefined
        selection.send({ type: 'PRESS_CANVAS', point, nodes })
      }
    }
    if (connecting) {
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: 'START', id: nodeId, point: selectionPoint(position).world })
    }
    const panning = actor.getSnapshot().matches({ gesture: 'panning' })
    canPlaceNode = !panning && !selecting && !connecting && event.button === 0
    if (!panning && !selecting && !connecting) return

    // Capture on the pressed node descendant to preserve its native click and double-click targets.
    const element = (selecting || connecting) && node ? event.target : board
    capture = { id: event.pointerId, element }
    element.setPointerCapture(event.pointerId)
    if (panning) event.preventDefault()
  }
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element) || event.target.closest('[data-board-chrome], [data-edge-id], [data-edge-chip]')) return
    if (actor.getSnapshot().context.tool === 'pointer') connections.send({ type: 'CLEAR' })
    if (canPlaceNode && !event.target.closest('[data-node-id]')) {
      actor.send({ type: 'CANVAS_CLICK', ...local(event) })
    }
  }
  const onHover = (event: PointerEvent) => {
    const over = event.target instanceof Element && event.target.closest('[data-board-chrome], [data-node-id], [data-edge-id], [data-edge-chip]')
    hover = over || event.pointerType === 'touch' ? null : local(event)
    schedulePaint()
  }
  const onLeave = () => {
    hover = null
    schedulePaint()
  }
  const onPointerMove = (event: PointerEvent) => {
    onHover(event)
    if (event.pointerId !== capture?.id) return
    const position = local(event)
    const point = selectionPoint(position)
    selection.send({ type: 'MOVE', point })
    if (connections.getSnapshot().matches('connecting')) connections.send({ type: 'MOVE', point: point.world })
    actor.send({ type: 'POINTER_MOVE', ...position })
  }
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== capture?.id) return
    capture = null // The browser releases capture after pointerup.
    selection.send({ type: 'RELEASE', point: selectionPoint(local(event)) })
    actor.send({ type: 'POINTER_UP' })
    if (connections.getSnapshot().matches('connecting')) {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-node-id]')
      connections.send({ type: 'DROP', id: target?.dataset.nodeId ?? null })
    }
  }
  const cancelGesture = () => {
    const previous = capture
    capture = null
    if (previous?.element.hasPointerCapture(previous.id)) previous.element.releasePointerCapture(previous.id)
    selection.send({ type: 'CANCEL' })
    connections.send({ type: 'CANCEL' })
    actor.send({ type: 'POINTER_CANCEL' })
  }
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === capture?.id) cancelGesture()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape') {
      cancelGesture()
      actor.send({ type: 'SPACE_CANCEL' })
      actor.send({ type: 'ESCAPE' })
      connections.send({ type: 'CLEAR' })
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
      if (capture) return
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
    actor.send({ type: 'SPACE_CANCEL' })
    cancelGesture()
  }

  board.addEventListener('wheel', onWheel, { passive: false })
  board.addEventListener('click', onClick)
  board.addEventListener('pointerdown', onPointerDown)
  board.addEventListener('pointermove', onPointerMove)
  board.addEventListener('pointerup', onPointerUp)
  board.addEventListener('pointercancel', onPointerCancel)
  board.addEventListener('pointerleave', onLeave)
  board.addEventListener('lostpointercapture', onPointerCancel)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  return () => {
    viewportSubscription.unsubscribe()
    selectionSubscription.unsubscribe()
    connectionSubscription.unsubscribe()
    cancelAnimationFrame(frame)
    board.removeEventListener('wheel', onWheel)
    board.removeEventListener('click', onClick)
    board.removeEventListener('pointerdown', onPointerDown)
    board.removeEventListener('pointermove', onPointerMove)
    board.removeEventListener('pointerup', onPointerUp)
    board.removeEventListener('pointercancel', onPointerCancel)
    board.removeEventListener('pointerleave', onLeave)
    board.removeEventListener('lostpointercapture', onPointerCancel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
