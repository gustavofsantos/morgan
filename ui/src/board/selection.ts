import { assign, emit, setup } from 'xstate'
import { resizeItems, type ScaledItem } from './interaction/groupResize'
import type { Box, Handle, ResizeKeys } from './interaction/transform'
import { sizingOf } from './itemSizing'
import { type BoardNode, type NodeKind, type NodeMode } from './model'

type Point = { x: number; y: number }
type Pointer = { screen: Point; world: Point }
type Bounds = Point & { w: number; h: number }
type NodeBounds = Bounds & { id: string }

type NodePress = { type: 'PRESS_NODE'; point: Pointer; id: string; shift: boolean }
/** A press on empty canvas starts a marquee over `nodes`; with Shift it adds to the selection. */
type CanvasPress = { type: 'PRESS_CANVAS'; point: Pointer; nodes: readonly NodeBounds[]; shift?: boolean | undefined }
export type ResizedNode = Pick<BoardNode, 'id' | 'kind' | 'mode' | 'x' | 'y' | 'w' | 'h'>
/** A press on a handle of the selection's box: one item, or several scaled together (#158). */
type ResizePress = { type: 'PRESS_RESIZE'; point: Pointer; nodes: readonly ResizedNode[]; handle: Handle }
/** An item's box during or after a resize. */
export type ResizedBox = Box & { id: string }
/** `keys` are the modifiers held now: Shift keeps a resize's ratio, Alt resizes from the centre. */
type Motion = { type: 'MOVE' | 'RELEASE'; point: Pointer; keys?: ResizeKeys | undefined }
type Event =
  | NodePress
  | CanvasPress
  | ResizePress
  | Motion
  | { type: 'NUDGE'; delta: Point }
  | { type: 'CANCEL' }
  | { type: 'NODE_CREATED'; id: string; kind: NodeKind | 'shape' | 'text' }
  | { type: 'EDIT_POSTIT'; id: string }
  | { type: 'CLEAR_NODES' }
  | { type: 'SELECT'; ids: readonly string[] }
  | { type: 'FINISH_EDIT' }
  /** A post-it's text started with `[] `: it becomes a todo list (#167). */
  | { type: 'CONVERT_NOTE'; contentId: string }

type Selection = {
  ids: readonly string[]
  editingId: string | null
  press: NodePress | CanvasPress | ResizePress | null
  offset: Point
  marquee: { bounds: Bounds; ids: readonly string[] } | null
  resizePreview: readonly ResizedBox[] | null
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
  if (press?.type !== 'PRESS_CANVAS') return null
  const bounds = marqueeBetween(press.point.world, point.world)
  const touched = press.nodes.filter((node) => touches(bounds, node)).map((node) => node.id)
  const ids = press.shift ? [...new Set([...context.ids, ...touched])] : touched
  const previous = context.marquee?.ids ?? context.ids
  return { bounds, ids: ids.length === previous.length && ids.every((id, i) => id === previous[i]) ? previous : ids }
}

const NO_KEYS: ResizeKeys = { shift: false, alt: false }

const boxOf = ({ id, x, y, w, h }: ResizedNode): ResizedBox => ({ id, x, y, w, h })

function scaledItem(node: ResizedNode): ScaledItem {
  const { resizable, minimum } = sizingOf(node.kind)
  return { ...boxOf(node), minimum: resizable ? minimum : null }
}

function resizeAt(press: ResizePress, motion: Motion): ResizedBox[] {
  const delta = difference(press.point.world, motion.point.world)
  const keys = motion.keys ?? NO_KEYS
  if (delta.x === 0 && delta.y === 0 && !keys.alt) return press.nodes.map(boxOf)
  return resizeItems(press.nodes.map(scaledItem), { handle: press.handle, delta }, keys)
}

const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
const changed = (press: ResizePress, boxes: readonly ResizedBox[]) => boxes.some((box, i) => !sameBox(box, press.nodes[i]))

const isMotion = (event: Event): event is Motion => event.type === 'MOVE' || event.type === 'RELEASE'

export const selectionMachine = setup({
  types: {
    context: {} as Selection,
    events: {} as Event,
    emitted: {} as
      | { type: 'moveNodes'; ids: readonly string[]; delta: Point }
      /** An arrow-key step; a run of them within a second is one undo step. */
      | { type: 'nudgeNodes'; ids: readonly string[]; delta: Point }
      | { type: 'resizeNodes'; items: readonly { id: string; mode: NodeMode; box: Box }[] }
      | { type: 'convertNote'; contentId: string },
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
      return changed(press, resizeAt(press, event))
    },
  },
  actions: {
    beginPress: assign(({ event }) => event.type === 'PRESS_NODE' || event.type === 'PRESS_CANVAS' ? { press: event } : {}),
    beginResize: assign(({ context, event }) => {
      if (event.type !== 'PRESS_RESIZE') return {}
      const ids = event.nodes.map((node) => node.id)
      const same = ids.length === context.ids.length && ids.every((id) => context.ids.includes(id))
      return { press: event, ids: same ? context.ids : ids, resizePreview: event.nodes.map(boxOf) }
    }),
    resize: assign(({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) return {}
      return { resizePreview: resizeAt(press, event) }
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
    resizeNodes: emit(({ context, event }) => {
      const press = context.press
      if (press?.type !== 'PRESS_RESIZE' || !isMotion(event)) throw new Error('Resizing requires a pointer gesture')
      const items = resizeAt(press, event).map(({ id, ...box }, i) => ({ id, mode: press.nodes[i].mode, box }))
      return { type: 'resizeNodes', items }
    }),
    nudge: emit(({ context, event }) => {
      if (event.type !== 'NUDGE') throw new Error('Nudging nodes requires a direction')
      return { type: 'nudgeNodes', ids: context.ids, delta: event.delta }
    }),
  },
}).createMachine({
  context: { ids: [], editingId: null, ...FINISHED },
  initial: 'idle',
  on: {
    NODE_CREATED: { actions: assign(({ event }) => ({
      ids: [event.id],
      editingId: event.kind === 'postit' || event.kind === 'todo' || event.kind === 'shape' || event.kind === 'text' ? event.id : null,
    })) },
    EDIT_POSTIT: { actions: assign(({ event }) => ({ ids: [event.id], editingId: event.id })) },
    CLEAR_NODES: { actions: ['clearSelection', assign({ editingId: null })] },
    FINISH_EDIT: { actions: assign({ editingId: null }) },
    CONVERT_NOTE: { actions: [assign({ editingId: null }), emit(({ event }) => ({ type: 'convertNote' as const, contentId: event.type === 'CONVERT_NOTE' ? event.contentId : '' }))] },
    CANCEL: { target: '.idle', actions: 'finishGesture' },
  },
  states: {
    idle: {
      on: {
        PRESS_NODE: { target: 'nodePressed', actions: 'beginPress' },
        PRESS_RESIZE: { target: 'resizing', actions: 'beginResize' },
        PRESS_CANVAS: { target: 'marquee', actions: 'beginPress' },
        SELECT: { actions: assign(({ event }) => ({ ids: event.ids, editingId: null })) },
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
          { guard: 'changedSize', target: 'idle', actions: ['resizeNodes', 'finishGesture'] },
          { target: 'idle', actions: 'finishGesture' },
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
