// Board gestures: paints the view and the gesture previews to the DOM, and routes the wheel and the
// keys. Pointer presses go through the tool router (interaction/router.ts).
import type { ActorRefFrom } from 'xstate'
import { connectionPainter } from './connectionPreview'
import type { connectionsMachine } from './connections'
import type { OpenBoard } from './openBoard'
import type { removalToastMachine } from './removalToast'
import type { selectionMachine } from './selection'
import { type viewportMachine, type Tool } from './viewport'
import { escapeClearsSelection } from './commandRules'
import { bindTools } from './interaction/router'

export const INITIAL_VIEW = { x: 120, y: 120, scale: 1 }
const GRID = 24
const LINE_HEIGHT = 16
const TOOL_KEYS: Record<string, Tool> = { v: 'pointer', h: 'hand', d: 'doc', c: 'connection', n: 'postit', s: 'session' }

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

/** Routes board gestures and paints their intermediate positions directly to the DOM. Returns the cleanup. */
export function bindViewport(board: HTMLElement, machines: Machines): () => void {
  const { actor, selection, connections, board: open } = machines
  const world = board.querySelector<HTMLElement>('.board__world')
  if (!world) return () => {}

  const paintConnections = connectionPainter(world)
  const tools = bindTools(board, machines)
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
    const panning = tools.panning()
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
  const stopToolSubscription = tools.subscribe(schedulePaint)

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = board.getBoundingClientRect()
    return { px: event.clientX - rect.left, py: event.clientY - rect.top }
  }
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
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element) || event.target.closest('[data-board-chrome], [data-edge-chip]')) return
    if (actor.getSnapshot().context.tool === 'pointer') connections.send({ type: 'CLEAR' })
  }
  const cancelGesture = () => {
    tools.cancel()
    connections.send({ type: 'CANCEL' })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape') {
      if (escapeClearsSelection(escapeFacts({ actor, selection }, tools.pressing()))) selection.send({ type: 'CLEAR_NODES' })
      cancelGesture()
      actor.send({ type: 'SPACE_CANCEL' })
      actor.send({ type: 'ESCAPE' })
      connections.send({ type: 'CLEAR' })
    }
    if (tools.key(event)) {
      event.preventDefault()
      return
    }
    if (event.code === 'Space') {
      if (tools.pressing()) return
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
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  return () => {
    viewportSubscription.unsubscribe()
    selectionSubscription.unsubscribe()
    connectionSubscription.unsubscribe()
    stopToolSubscription()
    tools.stop()
    cancelAnimationFrame(frame)
    board.removeEventListener('wheel', onWheel)
    board.removeEventListener('click', onClick)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
