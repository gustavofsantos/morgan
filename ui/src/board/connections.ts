import { assign, emit, setup } from 'xstate'

type Point = { x: number; y: number }
export type NodeRect = Point & { w: number; h: number }
type Draft = { from: string; point: Point }
type Context = { draft: Draft | null; selectedId: string | null; editingId: string | null }
type Event =
  | { type: 'START'; id: string; point: Point }
  | { type: 'MOVE'; point: Point }
  | { type: 'DROP'; id: string | null }
  | { type: 'CANCEL' }
  | { type: 'SELECT'; id: string }
  | { type: 'CLEAR' }
  | { type: 'EDIT'; id: string }
  | { type: 'FINISH_EDIT' }

export const connectionsMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Event,
    emitted: {} as { type: 'createConnection'; from: string; to: string },
  },
  guards: {
    validDrop: ({ context, event }) => event.type === 'DROP' && !!event.id && event.id !== context.draft?.from,
  },
  actions: {
    connect: emit(({ context, event }) => {
      if (event.type !== 'DROP' || !event.id || !context.draft) {
        throw new Error('A connection requires two endpoints')
      }
      return { type: 'createConnection', from: context.draft.from, to: event.id }
    }),
    clearDraft: assign({ draft: null }),
  },
}).createMachine({
  context: { draft: null, selectedId: null, editingId: null },
  initial: 'idle',
  on: {
    SELECT: { actions: assign(({ event }) => ({ selectedId: event.id, editingId: null })) },
    CLEAR: { actions: assign({ selectedId: null, editingId: null }) },
    EDIT: { actions: assign(({ event }) => ({ selectedId: event.id, editingId: event.id })) },
    FINISH_EDIT: { actions: assign({ editingId: null }) },
    CANCEL: { target: '.idle', actions: 'clearDraft' },
  },
  states: {
    idle: {
      on: {
        START: { target: 'connecting', actions: assign(({ event }) => ({
          draft: { from: event.id, point: event.point }, selectedId: null, editingId: null,
        })) },
      },
    },
    connecting: {
      on: {
        MOVE: { actions: assign(({ context, event }) => ({
          draft: { from: context.draft!.from, point: event.point },
        })) },
        DROP: [
          { guard: 'validDrop', target: 'idle', actions: ['connect', 'clearDraft'] },
          { target: 'idle', actions: 'clearDraft' },
        ],
      },
    },
  },
})

function center(node: NodeRect): Point {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 }
}

export function anchor(node: NodeRect, target: Point): Point {
  const origin = center(node)
  const dx = target.x - origin.x
  const dy = target.y - origin.y
  const scale = Math.max(Math.abs(dx) / (node.w / 2), Math.abs(dy) / (node.h / 2))
  return scale > 0 && Number.isFinite(scale) ? { x: origin.x + dx / scale, y: origin.y + dy / scale } : origin
}

export function connectionGeometry(from: NodeRect, to: NodeRect) {
  const start = anchor(from, center(to))
  const end = anchor(to, center(from))
  return { start, end, middle: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } }
}

/** Box covering the origin and every node, used to size the connection SVG. */
export function nodesBounds(nodes: readonly NodeRect[]) {
  let left = 0
  let top = 0
  let right = 1
  let bottom = 1
  for (const node of nodes) {
    left = Math.min(left, node.x)
    top = Math.min(top, node.y)
    right = Math.max(right, node.x + node.w)
    bottom = Math.max(bottom, node.y + node.h)
  }
  return { left, top, width: right - left, height: bottom - top }
}
