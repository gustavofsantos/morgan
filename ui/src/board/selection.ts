import { assign, emit, setup } from 'xstate'
import { NODE_SIZES, type BoardNode, type NodeKind, type NodeMode, type NodeSize } from './model'

type Point = { x: number; y: number }
type Pointer = { screen: Point; world: Point }
type Bounds = Point & { w: number; h: number }
type NodeBounds = Bounds & { id: string }

type NodePress = { type: 'PRESS_NODE'; point: Pointer; id: string; shift: boolean }
type CanvasPress = { type: 'PRESS_CANVAS'; point: Pointer; nodes?: readonly NodeBounds[] | undefined }
type ResizePress = {
  type: 'PRESS_RESIZE'
  point: Pointer
  node: Pick<BoardNode, 'id' | 'kind' | 'mode' | 'w' | 'h'>
}
type Motion = { type: 'MOVE' | 'RELEASE'; point: Pointer }
type Event =
  | NodePress
  | CanvasPress
  | ResizePress
  | Motion
  | { type: 'NUDGE'; delta: Point }
  | { type: 'CANCEL' }
  | { type: 'NODE_CREATED'; id: string; kind: NodeKind }
  | { type: 'EDIT_POSTIT'; id: string }
  | { type: 'CLEAR_NODES' }
  | { type: 'FINISH_EDIT' }

type Selection = {
  ids: readonly string[]
  editingId: string | null
  press: NodePress | CanvasPress | ResizePress | null
  offset: Point
  marquee: { bounds: Bounds; ids: readonly string[] } | null
  resizePreview: (NodeSize & { id: string }) | null
}

const NO_OFFSET: Point = { x: 0, y: 0 }
const FINISHED = { press: null, offset: NO_OFFSET, marquee: null, resizePreview: null }
const DRAG_THRESHOLD = 3

function difference(from: Point, to: Point): Point {
  return { x: to.x - from.x, y: to.y - from.y }
}

function selectedForDrag(ids: readonly string[], press: NodePress): readonly string[] {
  if (ids.includes(press.id)) return ids
  return press.shift ? [...ids, press.id] : [press.id]
}

function selectedForClick(ids: readonly string[], id: string, shift = false): readonly string[] {
  if (!shift) return ids.length === 1 && ids[0] === id ? ids : [id]
  return ids.includes(id) ? ids.filter((selected) => selected !== id) : [...ids, id]
}

function marqueeBetween(from: Point, to: Point): Bounds {
  return {
    x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
    w: Math.abs(from.x - to.x), h: Math.abs(from.y - to.y),
  }
}

function touches(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
}

function marqueeAt(context: Selection, point: Pointer) {
  const press = context.press
  if (press?.type !== 'PRESS_CANVAS' || !press.nodes) return null
  const bounds = marqueeBetween(press.point.world, point.world)
  const ids = press.nodes.filter((node) => touches(bounds, node)).map((node) => node.id)
  const previous = context.marquee?.ids ?? context.ids
  return { bounds, ids: ids.length === previous.length && ids.every((id, i) => id === previous[i]) ? previous : ids }
}

function resizeAt(press: ResizePress, point: Pointer): NodeSize {
  const { x, y } = difference(press.point.world, point.world)
  const { kind, w, h } = press.node
  if (x === 0 && y === 0) return { w, h }
  const minimum = NODE_SIZES[kind].minimum
  return { w: Math.max(minimum.w, w + x), h: Math.max(minimum.h, h + y) }
}

const isMotion = (event: Event): event is Motion => event.type === 'MOVE' || event.type === 'RELEASE'

export const selectionMachine = setup({
  types: {
    context: {} as Selection,
    events: {} as Event,
    emitted: {} as
      | { type: 'moveNodes'; ids: readonly string[]; delta: Point }
      | { type: 'resizeNode'; id: string; mode: NodeMode; size: NodeSize },
  },
  guards: {
    movedPastThreshold: ({ context, event }) => {
      if (!context.press || !isMotion(event)) return false
      const { x, y } = difference(context.press.point.screen, event.point.screen)
      return Math.hypot(x, y) >= DRAG_THRESHOLD
    },
    movedInWorld: ({ context, event }) => {
      if (!context.press || !isMotion(event)) return false
      const { x, y } = difference(context.press.point.world, event.point.world)
      return x !== 0 || y !== 0
    },
    changedSize: ({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) return false
      const size = resizeAt(press, event.point)
      return size.w !== press.node.w || size.h !== press.node.h
    },
  },
  actions: {
    beginPress: assign(({ event }) => event.type === 'PRESS_NODE' || event.type === 'PRESS_CANVAS' ? { press: event } : {}),
    beginResize: assign(({ context, event }) => {
      if (event.type !== 'PRESS_RESIZE') return {}
      const { id, w, h } = event.node
      return {
        press: event,
        ids: selectedForClick(context.ids, id),
        resizePreview: { id, w, h },
      }
    }),
    resize: assign(({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) return {}
      return { resizePreview: { id: press.node.id, ...resizeAt(press, event.point) } }
    }),
    beginDrag: assign(({ context }) => context.press?.type === 'PRESS_NODE' ? { ids: selectedForDrag(context.ids, context.press) } : {}),
    drag: assign(({ context, event }) => context.press && isMotion(event)
      ? { offset: difference(context.press.point.world, event.point.world) } : {}),
    clickNode: assign(({ context }) => context.press?.type === 'PRESS_NODE'
      ? { ids: selectedForClick(context.ids, context.press.id, context.press.shift) } : {}),
    updateMarquee: assign(({ context, event }) => isMotion(event) ? { marquee: marqueeAt(context, event.point) } : {}),
    finishMarquee: assign(({ context, event }) => isMotion(event) ? { ids: marqueeAt(context, event.point)?.ids ?? [] } : {}),
    clearSelection: assign(({ context }) => context.ids.length > 0 ? { ids: [] } : {}),
    finishGesture: assign(FINISHED),
    moveNodes: emit(({ context, event }) => {
      if (!context.press || !isMotion(event)) throw new Error('Moving nodes requires a pointer gesture')
      return { type: 'moveNodes', ids: context.ids, delta: difference(context.press.point.world, event.point.world) }
    }),
    resizeNode: emit(({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) throw new Error('Resizing requires a pointer gesture')
      return { type: 'resizeNode', id: press.node.id, mode: press.node.mode, size: resizeAt(press, event.point) }
    }),
    nudge: emit(({ context, event }) => {
      if (event.type !== 'NUDGE') throw new Error('Nudging nodes requires a direction')
      return { type: 'moveNodes', ids: context.ids, delta: event.delta }
    }),
  },
}).createMachine({
  context: { ids: [], editingId: null, ...FINISHED },
  initial: 'idle',
  on: {
    NODE_CREATED: { actions: assign(({ event }) => ({
      ids: [event.id],
      editingId: event.kind === 'postit' ? event.id : null,
    })) },
    EDIT_POSTIT: { actions: assign(({ event }) => ({ ids: [event.id], editingId: event.id })) },
    CLEAR_NODES: { actions: ['clearSelection', assign({ editingId: null })] },
    FINISH_EDIT: { actions: assign({ editingId: null }) },
    CANCEL: { target: '.idle', actions: 'finishGesture' },
  },
  states: {
    idle: {
      on: {
        PRESS_NODE: { target: 'nodePressed', actions: 'beginPress' },
        PRESS_RESIZE: { target: 'resizing', actions: 'beginResize' },
        PRESS_CANVAS: [
          { guard: ({ event }) => event.nodes !== undefined, target: 'marquee', actions: 'beginPress' },
          { target: 'canvasPressed', actions: 'beginPress' },
        ],
        NUDGE: { guard: ({ context }) => context.ids.length > 0 && !context.editingId, actions: 'nudge' },
      },
    },
    nodePressed: {
      on: {
        MOVE: { guard: 'movedPastThreshold', target: 'dragging', actions: ['beginDrag', 'drag'] },
        RELEASE: [
          { guard: 'movedPastThreshold', target: 'idle', actions: ['beginDrag', 'moveNodes', 'finishGesture'] },
          { target: 'idle', actions: ['clickNode', 'finishGesture'] },
        ],
      },
    },
    dragging: {
      on: {
        MOVE: { actions: 'drag' },
        RELEASE: [
          { guard: 'movedInWorld', target: 'idle', actions: ['moveNodes', 'finishGesture'] },
          { target: 'idle', actions: 'finishGesture' },
        ],
      },
    },
    resizing: {
      on: {
        MOVE: { actions: 'resize' },
        RELEASE: [
          { guard: 'changedSize', target: 'idle', actions: ['resizeNode', 'finishGesture'] },
          { target: 'idle', actions: 'finishGesture' },
        ],
      },
    },
    canvasPressed: {
      on: {
        MOVE: { guard: 'movedPastThreshold', target: 'idle', actions: 'finishGesture' },
        RELEASE: [
          { guard: 'movedPastThreshold', target: 'idle', actions: 'finishGesture' },
          { target: 'idle', actions: ['clearSelection', 'finishGesture'] },
        ],
      },
    },
    marquee: {
      on: {
        MOVE: { actions: 'updateMarquee' },
        RELEASE: [
          { guard: 'movedPastThreshold', target: 'idle', actions: ['finishMarquee', 'finishGesture'] },
          { target: 'idle', actions: ['clearSelection', 'finishGesture'] },
        ],
      },
    },
  },
})

/** Drop and nudge change positions in a single Automerge transaction. */
export function moveBoardNodes(
  nodes: Record<string, { x?: unknown; y?: unknown }>,
  ids: readonly string[],
  delta: Point,
): void {
  for (const id of ids) {
    const node = nodes[id]
    if (!node || typeof node.x !== 'number' || typeof node.y !== 'number') continue
    node.x += delta.x
    node.y += delta.y
  }
}
