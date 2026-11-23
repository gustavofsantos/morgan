// The board's tools as machines on the shared contract (contract.ts, #152). Each takes the actors it
// drives as input: Pointer drives the selection machine, Hand the viewport, placement the viewport's
// placement, Connection the connections machine. The router picks one per press (route.ts).
import { assign, setup, type ActorRefFrom } from 'xstate'
import type { BoardView } from '../boardView'
import type { connectionsMachine } from '../connections'
import type { OpenBoard } from '../openBoard'
import type { Hit } from '../render/hit'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import { CLICK_SLOP, movedPast, type ToolEvent, type ToolPoint } from './contract'

type Selection = ActorRefFrom<typeof selectionMachine>
type Viewport = ActorRefFrom<typeof viewportMachine>
type Connections = ActorRefFrom<typeof connectionsMachine>

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

/** Arrow keys move the selection 1 board px, 10 with Shift. */
export function nudgeFor(key: string, shift: boolean) {
  const direction = ARROWS[key]
  if (!direction) return undefined
  const step = shift ? 10 : 1
  return { x: direction.x * step, y: direction.y * step }
}

/** The items a handle resizes: the whole selection when the handle is on its box, else the one item. */
function resized(selection: Selection, view: BoardView, id: string) {
  const { ids } = selection.getSnapshot().context
  const nodes = (ids.includes(id) ? ids : [id]).flatMap((selected) => view.node(selected) ?? [])
  return nodes.length > 0 ? nodes : undefined
}

/** A Pointer press: a handle starts a resize, a node a press (drag or click), the canvas a marquee. */
function press(selection: Selection, board: OpenBoard, event: { at: ToolPoint; hit: Hit; shift: boolean }) {
  const { at: point, hit, shift } = event
  const view = board.view.getSnapshot()
  const nodes = hit.kind === 'handle' ? resized(selection, view, hit.id) : undefined
  if (hit.kind === 'handle' && nodes) selection.send({ type: 'PRESS_RESIZE', point, nodes, handle: hit.handle })
  else if (hit.kind === 'node' || hit.kind === 'handle') selection.send({ type: 'PRESS_NODE', point, id: hit.id, shift })
  else selection.send({ type: 'PRESS_CANVAS', point, nodes: view.nodes, shift })
}

/** Pointer: select, marquee, move and resize, through the selection machine. */
export const pointerTool = setup({
  types: { context: {} as { selection: Selection; board: OpenBoard }, input: {} as { selection: Selection; board: OpenBoard }, events: {} as ToolEvent },
}).createMachine({
  id: 'pointerTool',
  context: ({ input }) => input,
  on: {
    'tool.down': { actions: ({ context, event }) => press(context.selection, context.board, { at: event.at, hit: event.hit, shift: event.keys.shift }) },
    'tool.move': { actions: ({ context, event }) => context.selection.send({ type: 'MOVE', point: event.at, keys: event.keys }) },
    'tool.up': { actions: ({ context, event }) => context.selection.send({ type: 'RELEASE', point: event.at, keys: event.keys }) },
    'tool.cancel': { actions: ({ context }) => context.selection.send({ type: 'CANCEL' }) },
    'tool.key': {
      actions: ({ context, event }) => {
        const delta = nudgeFor(event.key, event.keys.shift)
        if (delta) context.selection.send({ type: 'NUDGE', delta })
      },
    },
  },
})

/** Hand (and Space, the middle button, the Comment tool on empty canvas): drag to pan. */
export const handTool = setup({
  types: {
    context: {} as { viewport: Viewport; last: { x: number; y: number } },
    input: {} as { viewport: Viewport },
    events: {} as ToolEvent,
  },
}).createMachine({
  id: 'handTool',
  context: ({ input }) => ({ viewport: input.viewport, last: { x: 0, y: 0 } }),
  initial: 'idle',
  states: {
    idle: {
      on: {
        'tool.down': {
          target: 'panning',
          actions: [assign(({ event }) => ({ last: event.at.screen })), ({ context }) => context.viewport.send({ type: 'SPACE_USED' })],
        },
      },
    },
    panning: {
      on: {
        'tool.move': {
          actions: [
            ({ context, event }) => context.viewport.send({ type: 'PAN_BY', dx: event.at.screen.x - context.last.x, dy: event.at.screen.y - context.last.y }),
            assign(({ event }) => ({ last: event.at.screen })),
          ],
        },
        'tool.up': 'idle',
        'tool.cancel': 'idle',
      },
    },
  },
})

/** Document, Post-it and Session: a click on empty canvas places one; a drag places nothing. */
export const placeTool = setup({
  types: {
    context: {} as { viewport: Viewport; start: { x: number; y: number } },
    input: {} as { viewport: Viewport },
    events: {} as ToolEvent,
  },
}).createMachine({
  id: 'placeTool',
  context: ({ input }) => ({ viewport: input.viewport, start: { x: 0, y: 0 } }),
  initial: 'idle',
  states: {
    idle: { on: { 'tool.down': { target: 'pressed', actions: assign(({ event }) => ({ start: event.at.screen })) } } },
    pressed: {
      on: {
        'tool.move': { guard: ({ context, event }) => movedPast(context.start, event.at.screen, CLICK_SLOP), target: 'idle' },
        'tool.up': {
          target: 'idle',
          actions: ({ context, event }) => context.viewport.send({ type: 'CANVAS_CLICK', px: event.at.screen.x, py: event.at.screen.y }),
        },
        'tool.cancel': 'idle',
      },
    },
  },
})

const nodeOf = (hit: Hit) => (hit.kind === 'node' || hit.kind === 'handle' ? hit.id : null)

/** Connection: press on an item, drag, release on another to connect them. */
export const connectionTool = setup({
  types: {
    context: {} as { connections: Connections; selection: Selection },
    input: {} as { connections: Connections; selection: Selection },
    events: {} as ToolEvent,
  },
}).createMachine({
  id: 'connectionTool',
  context: ({ input }) => input,
  on: {
    'tool.down': {
      actions: ({ context, event }) => {
        const id = nodeOf(event.hit)
        if (!id) return
        context.selection.send({ type: 'CLEAR_NODES' })
        context.connections.send({ type: 'START', id, point: event.at.world })
      },
    },
    'tool.move': { actions: ({ context, event }) => context.connections.send({ type: 'MOVE', point: event.at.world }) },
    'tool.up': { actions: ({ context, event }) => context.connections.send({ type: 'DROP', id: nodeOf(event.hit) }) },
    'tool.cancel': { actions: ({ context }) => context.connections.send({ type: 'CANCEL' }) },
  },
})
