// The Shape tool as a machine on the tool contract (#155): press and release in place places the
// type's default size centred on the point; press, drag and release draws the box between them
// (Shift keeps the type's ratio, Alt draws from the centre). The draft shows on the canvas while
// dragging (the viewport's `shapeDraft`); a release asks the viewport to place the shape.
import { assign, setup, type ActorRefFrom } from 'xstate'
import { shapeSpec } from '../shapes'
import type { viewportMachine } from '../viewport'
import { CLICK_SLOP, movedPast, type Keys, type ToolEvent, type ToolPoint } from './contract'
import { clickBox, dragBox } from './shapeDraw'

type Viewport = ActorRefFrom<typeof viewportMachine>

/** The box the press and the pointer draw, for the viewport's current shape type. */
function drawn(viewport: Viewport, start: ToolPoint, drag: { at: ToolPoint; keys: Keys }) {
  const { size } = shapeSpec(viewport.getSnapshot().context.shape)
  return dragBox({ from: start.world, to: drag.at.world, size }, drag.keys)
}

export const shapeTool = setup({
  types: {
    context: {} as { viewport: Viewport; start: ToolPoint | null },
    input: {} as { viewport: Viewport },
    events: {} as ToolEvent,
  },
  guards: {
    pastSlop: ({ context, event }) => event.type === 'tool.move' && context.start !== null && movedPast(context.start.screen, event.at.screen, CLICK_SLOP),
  },
  actions: {
    begin: assign(({ event }) => (event.type === 'tool.down' ? { start: event.at } : {})),
    draft: ({ context, event }) => {
      if (event.type !== 'tool.move' || !context.start) return
      context.viewport.send({ type: 'SHAPE_DRAFT', box: drawn(context.viewport, context.start, event) })
    },
    placeDrawn: ({ context, event }) => {
      if (event.type !== 'tool.up' || !context.start) return
      context.viewport.send({ type: 'SHAPE_PLACE', box: drawn(context.viewport, context.start, event) })
    },
    placeClick: ({ context, event }) => {
      if (event.type !== 'tool.up') return
      const { size } = shapeSpec(context.viewport.getSnapshot().context.shape)
      context.viewport.send({ type: 'SHAPE_PLACE', box: clickBox(event.at.world, size) })
    },
    clearDraft: ({ context }) => context.viewport.send({ type: 'SHAPE_DRAFT', box: null }),
  },
}).createMachine({
  id: 'shapeTool',
  context: ({ input }) => ({ viewport: input.viewport, start: null }),
  initial: 'idle',
  states: {
    idle: { on: { 'tool.down': { target: 'pressed', actions: 'begin' } } },
    pressed: {
      on: {
        'tool.move': { guard: 'pastSlop', target: 'drawing', actions: 'draft' },
        'tool.up': { target: 'idle', actions: 'placeClick' },
        'tool.cancel': 'idle',
      },
    },
    drawing: {
      on: {
        'tool.move': { actions: 'draft' },
        'tool.up': { target: 'idle', actions: 'placeDrawn' },
        'tool.cancel': { target: 'idle', actions: 'clearDraft' },
      },
    },
  },
})
