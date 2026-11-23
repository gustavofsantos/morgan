// The Connection tool (#156) on the tool contract. It takes presses the router sends it:
// - with the Connection tool (C): a press on an item, or on empty canvas (a free start), draws a new
//   connector; with the Pointer, a press on an item's anchor dot does;
// - with the Pointer, a press on a grip of the selected connector drags that end (rebinding or freeing
//   it), its elbow's middle segment, or its label along the line.
// It turns pointer points into ends (connectors/drop.ts) and feeds the connections machine, which
// holds the draft and emits the write on release. A press that never moves past the click slop
// writes nothing.
import { assign, setup, type ActorRefFrom } from 'xstate'
import type { connectionsMachine } from '../connections'
import { dropEnd, grabOf, type Grab } from '../connectors/drop'
import type { Point } from '../connectors/spec'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import { CLICK_SLOP, movedPast, type ToolEvent, type ToolPoint } from './contract'

type Deps = {
  connections: ActorRefFrom<typeof connectionsMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  viewport: ActorRefFrom<typeof viewportMachine>
  board: OpenBoard
}

type Context = Deps & { start: ToolPoint | null; grab: Grab | null; live: boolean }

const scaleOf = (context: Context) => context.viewport.getSnapshot().context.view.scale

function begin(context: Context, grab: Grab, at: Point) {
  const { connections, selection } = context
  switch (grab.kind) {
    case 'new':
      selection.send({ type: 'CLEAR_NODES' })
      connections.send({ type: 'START', from: grab.from, at })
      return
    case 'end':
      connections.send({ type: 'GRAB_END', id: grab.id, which: grab.which, end: grab.end })
      return
    case 'bend':
      connections.send({ type: 'GRAB_BEND', id: grab.id, bend: grab.bend })
      return
    case 'label':
      connections.send({ type: 'GRAB_LABEL', id: grab.id, labelAt: grab.labelAt })
  }
}

function follow(context: Context, at: ToolPoint) {
  const { grab, start, connections, board } = context
  if (!grab || !start) return
  if (grab.kind === 'new' || grab.kind === 'end') {
    connections.send({ type: 'MOVE', ...dropEnd(board, at.world, { scale: scaleOf(context), exclude: grab.exclude }) })
  } else if (grab.kind === 'bend') {
    const delta = grab.axis === 'x' ? at.world.x - start.world.x : at.world.y - start.world.y
    connections.send({ type: 'MOVE_BEND', bend: grab.bend + delta })
  } else {
    connections.send({ type: 'MOVE_LABEL', labelAt: grab.along(at.world) })
  }
}

export const connectorTool = setup({
  types: { context: {} as Context, input: {} as Deps, events: {} as ToolEvent },
  actions: {
    press: assign(({ context, event }) => {
      if (event.type !== 'tool.down') return {}
      const grab = grabOf(context.board, { hit: event.hit, at: event.at.world, tool: context.viewport.getSnapshot().context.tool })
      if (grab) begin(context, grab, event.at.world)
      return { start: event.at, grab, live: false }
    }),
    move: assign(({ context, event }) => {
      if (event.type !== 'tool.move' || !context.start) return {}
      const live = context.live || movedPast(context.start.screen, event.at.screen, CLICK_SLOP)
      if (live) follow(context, event.at)
      return { live }
    }),
    release: assign(({ context }) => {
      if (context.grab) context.connections.send({ type: 'DROP' })
      return { start: null, grab: null, live: false }
    }),
    cancel: assign(({ context }) => {
      context.connections.send({ type: 'CANCEL' })
      return { start: null, grab: null, live: false }
    }),
  },
}).createMachine({
  id: 'connectorTool',
  context: ({ input }) => ({ ...input, start: null, grab: null, live: false }),
  on: {
    'tool.down': { actions: 'press' },
    'tool.move': { actions: 'move' },
    'tool.up': { actions: 'release' },
    'tool.cancel': { actions: 'cancel' },
  },
})
