import { assign, emit, setup } from 'xstate'
import type { NodeKind } from './model'

type Point = { x: number; y: number }
type Pointer = { screen: Point; world: Point }
type Bounds = Point & { w: number; h: number }
type NodeBounds = Bounds & { id: string }

type NodePress = { type: 'PRESS_NODE'; point: Pointer; id: string; shift: boolean }
type CanvasPress = { type: 'PRESS_CANVAS'; point: Pointer; nodes?: readonly NodeBounds[] }
type Motion = { type: 'MOVE' | 'RELEASE'; point: Pointer }
type Event =
  | NodePress
  | CanvasPress
  | Motion
  | { type: 'NUDGE'; delta: Point }
  | { type: 'CANCEL' }
  | { type: 'NODE_CREATED'; id: string; kind: NodeKind }
  | { type: 'EDIT_POSTIT'; id: string }
  | { type: 'FINISH_EDIT' }

type Selection = {
  ids: readonly string[]
  editingId: string | null
  press: NodePress | CanvasPress | null
  offset: Point
  marquee: { bounds: Bounds; ids: readonly string[] } | null
}

const NO_OFFSET: Point = { x: 0, y: 0 }
const FINISHED = { press: null, offset: NO_OFFSET, marquee: null }
const DRAG_THRESHOLD = 3

function difference(from: Point, to: Point): Point {
  return { x: to.x - from.x, y: to.y - from.y }
}

function selectedForDrag(ids: readonly string[], press: NodePress): readonly string[] {
  if (ids.includes(press.id)) return ids
  return press.shift ? [...ids, press.id] : [press.id]
}

function selectedForClick(ids: readonly string[], press: NodePress): readonly string[] {
  if (!press.shift) return ids.length === 1 && ids[0] === press.id ? ids : [press.id]
  return ids.includes(press.id) ? ids.filter((id) => id !== press.id) : [...ids, press.id]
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

const isMotion = (event: Event): event is Motion => event.type === 'MOVE' || event.type === 'RELEASE'

export const selectionMachine = setup({
  types: {
    context: {} as Selection,
    events: {} as Event,
    emitted: {} as { type: 'moveNodes'; ids: readonly string[]; delta: Point },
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
  },
  actions: {
    beginPress: assign(({ event }) => event.type === 'PRESS_NODE' || event.type === 'PRESS_CANVAS' ? { press: event } : {}),
    beginDrag: assign(({ context }) => context.press?.type === 'PRESS_NODE' ? { ids: selectedForDrag(context.ids, context.press) } : {}),
    drag: assign(({ context, event }) => context.press && isMotion(event)
      ? { offset: difference(context.press.point.world, event.point.world) } : {}),
    clickNode: assign(({ context }) => context.press?.type === 'PRESS_NODE'
      ? { ids: selectedForClick(context.ids, context.press) } : {}),
    updateMarquee: assign(({ context, event }) => isMotion(event) ? { marquee: marqueeAt(context, event.point) } : {}),
    finishMarquee: assign(({ context, event }) => isMotion(event) ? { ids: marqueeAt(context, event.point)?.ids ?? [] } : {}),
    clearSelection: assign(({ context }) => context.ids.length > 0 ? { ids: [] } : {}),
    finishGesture: assign(FINISHED),
    moveNodes: emit(({ context, event }) => {
      if (!context.press || !isMotion(event)) throw new Error('Moving nodes requires a pointer gesture')
      return { type: 'moveNodes', ids: context.ids, delta: difference(context.press.point.world, event.point.world) }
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
    FINISH_EDIT: { actions: assign({ editingId: null }) },
    CANCEL: { target: '.idle', actions: 'finishGesture' },
  },
  states: {
    idle: {
      on: {
        PRESS_NODE: { target: 'nodePressed', actions: 'beginPress' },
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
