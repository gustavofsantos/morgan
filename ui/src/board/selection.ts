import { assign, emit, setup } from 'xstate'
import { resizeBox, type Box, type Handle, type ResizeKeys } from './interaction/transform'
import { NODE_SIZES, type BoardNode, type NodeKind, type NodeMode } from './model'

type Point = { x: number; y: number }
type Pointer = { screen: Point; world: Point }
type Bounds = Point & { w: number; h: number }
type NodeBounds = Bounds & { id: string }

type NodePress = { type: 'PRESS_NODE'; point: Pointer; id: string; shift: boolean }
type CanvasPress = { type: 'PRESS_CANVAS'; point: Pointer; nodes?: readonly NodeBounds[] | undefined }
type ResizePress = {
  type: 'PRESS_RESIZE'
  point: Pointer
  node: Pick<BoardNode, 'id' | 'kind' | 'mode' | 'x' | 'y' | 'w' | 'h'>
  handle: Handle
}
/** `keys` are the modifiers held now: Shift keeps a resize's ratio, Alt resizes from the centre. */
type Motion = { type: 'MOVE' | 'RELEASE'; point: Pointer; keys?: ResizeKeys | undefined }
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
  resizePreview: (Box & { id: string }) | null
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

const NO_KEYS: ResizeKeys = { shift: false, alt: false }

function resizeAt(press: ResizePress, motion: Motion): Box {
  const delta = difference(press.point.world, motion.point.world)
  const { kind, x, y, w, h } = press.node
  const keys = motion.keys ?? NO_KEYS
  if (delta.x === 0 && delta.y === 0 && !keys.alt) return { x, y, w, h }
  return resizeBox({ x, y, w, h }, { handle: press.handle, delta }, { ...keys, minimum: NODE_SIZES[kind].minimum })
}

const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

const isMotion = (event: Event): event is Motion => event.type === 'MOVE' || event.type === 'RELEASE'

export const selectionMachine = setup({
  types: {
    context: {} as Selection,
    events: {} as Event,
    emitted: {} as
      | { type: 'moveNodes'; ids: readonly string[]; delta: Point }
      | { type: 'resizeNode'; id: string; mode: NodeMode; box: Box },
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
      return !sameBox(resizeAt(press, event), press.node)
    },
  },
  actions: {
    beginPress: assign(({ event }) => event.type === 'PRESS_NODE' || event.type === 'PRESS_CANVAS' ? { press: event } : {}),
    beginResize: assign(({ context, event }) => {
      if (event.type !== 'PRESS_RESIZE') return {}
      const { id, x, y, w, h } = event.node
      return {
        press: event,
        ids: selectedForClick(context.ids, id),
        resizePreview: { id, x, y, w, h },
      }
    }),
    resize: assign(({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) return {}
      return { resizePreview: { id: press.node.id, ...resizeAt(press, event) } }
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
      return { type: 'resizeNode', id: press.node.id, mode: press.node.mode, box: resizeAt(press, event) }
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
