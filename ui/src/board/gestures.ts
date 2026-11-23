import type { ActorRefFrom } from 'xstate'
import { connectionPainter } from './connectionPreview'
import type { connectionsMachine } from './connections'
import type { OpenBoard } from './openBoard'
import type { removalToastMachine } from './removalToast'
import type { selectionMachine } from './selection'
import { screenToWorld, type viewportMachine, type Tool } from './viewport'
import { escapeClearsSelection } from './commandRules'
import { handleTarget, selectionFacts } from './interaction/handles'
import { hitAt, nodeIdAt, type Hit } from './render/hit'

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

/** The facts for the Escape rule, read before Escape cancels anything. */
function escapeFacts({ actor, selection }: Pick<Machines, 'actor' | 'selection'>, gesture: boolean) {
  const snapshot = selection.getSnapshot()
  const { ids, editingId } = snapshot.context
  return { tool: actor.getSnapshot().context.tool, nodeIds: ids, nodesIdle: snapshot.matches('idle'), editingNodeId: editingId, gesture }
}

type SelectionPoint = { screen: { x: number; y: number }; world: { x: number; y: number } }

/** A Pointer-tool press: a handle starts a resize, a node a press (drag or click), the canvas a marquee or a clear. */
function pressSelection({ selection, board }: Pick<Machines, 'selection' | 'board'>, press: { hit: Hit; point: SelectionPoint; shift: boolean }) {
  const { hit, point, shift } = press
  const view = board.view.getSnapshot()
  const node = hit.kind === 'handle' ? view.node(hit.id) : undefined
  if (hit.kind === 'handle' && node) selection.send({ type: 'PRESS_RESIZE', point, node, handle: hit.handle })
  else if (hit.kind === 'node' || hit.kind === 'handle') selection.send({ type: 'PRESS_NODE', point, id: hit.id, shift })
  else selection.send({ type: 'PRESS_CANVAS', point, nodes: view.nodes, shift })
}

/** Routes board gestures and paints their intermediate positions directly to the DOM. Returns the cleanup. */
export function bindViewport(board: HTMLElement, { actor, selection, connections, board: open }: Machines): () => void {
  const world = board.querySelector<HTMLElement>('.board__world')
  if (!world) return () => {}

  const paintConnections = connectionPainter(world)
  let capture: { id: number; element: Element } | null = null
  let canPlaceNode = true
  let resizedId: string | undefined
  let resizedNode: HTMLElement | null = null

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
      for (const side of ['x', 'y', 'w', 'h']) resizedNode?.style.removeProperty(`--node-preview-${side}`)
      resizedId = resize?.id
      resizedNode = resize ? world.querySelector(`[data-node-id="${CSS.escape(resize.id)}"]`) : null
    }
    if (resize && resizedNode) {
      for (const side of ['x', 'y', 'w', 'h'] as const) resizedNode.style.setProperty(`--node-preview-${side}`, `${resize[side]}px`)
    }
    const { ids, offset } = snapshot.context
    paintConnections(open.view.getSnapshot(), dragging ? { ids, offset } : null, resize)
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
    const position = local(event)
    const { world: at } = selectionPoint(position)
    const handles = handleTarget(open.view.getSnapshot(), selectionFacts(actor, selection))
    const hit = hitAt({ board: open, target: event.target, point: at, scale: actor.getSnapshot().context.view.scale, handles })
    const nodeId = hit.kind === 'node' || hit.kind === 'handle' ? hit.id : undefined
    const edge = hit.kind === 'edge'
    const { tool, spaceHeld } = actor.getSnapshot().context
    const primary = !spaceHeld && event.button === 0
    const selecting = primary && tool === 'pointer' && !edge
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
      target: nodeId ? 'node' : edge ? 'connection' : 'canvas',
      ...position,
    })
    if (selecting) pressSelection({ selection, board: open }, { hit, point: selectionPoint(position), shift: event.shiftKey })
    if (connecting) {
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: 'START', id: nodeId, point: selectionPoint(position).world })
    }
    const panning = actor.getSnapshot().matches({ gesture: 'panning' })
    canPlaceNode = !panning && !selecting && !connecting && event.button === 0
    if (!panning && !selecting && !connecting) return

    // Capture on the pressed node descendant to preserve its native click and double-click targets.
    const element = (selecting || connecting) && hit.kind === 'node' ? event.target : board
    capture = { id: event.pointerId, element }
    element.setPointerCapture(event.pointerId)
    if (panning) event.preventDefault()
  }
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element) || event.target.closest('[data-board-chrome], [data-edge-chip]')) return
    if (actor.getSnapshot().context.tool === 'pointer') connections.send({ type: 'CLEAR' })
    if (canPlaceNode && !nodeIdAt(event.target, selectionPoint(local(event)).world, open)) {
      actor.send({ type: 'CANVAS_CLICK', ...local(event) })
    }
  }
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== capture?.id) return
    const position = local(event)
    const point = selectionPoint(position)
    selection.send({ type: 'MOVE', point, keys: { shift: event.shiftKey, alt: event.altKey } })
    if (connections.getSnapshot().matches('connecting')) connections.send({ type: 'MOVE', point: point.world })
    actor.send({ type: 'POINTER_MOVE', ...position })
  }
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== capture?.id) return
    capture = null // The browser releases capture after pointerup.
    selection.send({ type: 'RELEASE', point: selectionPoint(local(event)), keys: { shift: event.shiftKey, alt: event.altKey } })
    actor.send({ type: 'POINTER_UP' })
    if (connections.getSnapshot().matches('connecting')) {
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const id = target ? nodeIdAt(target, selectionPoint(local(event)).world, open) : undefined
      connections.send({ type: 'DROP', id: id ?? null })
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
      if (escapeClearsSelection(escapeFacts({ actor, selection }, capture !== null))) selection.send({ type: 'CLEAR_NODES' })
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
    board.removeEventListener('lostpointercapture', onPointerCancel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
