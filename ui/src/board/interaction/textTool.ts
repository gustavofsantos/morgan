// The Text tool (#157, key T) on the tool contract: a click places a text item at the pointer and
// starts editing it, as wide as its words; a drag sets its width, and its text wraps there. The width
// being dragged shows on the canvas (the viewport's `textDraft`); a release asks the viewport to
// place it.
import { assign, setup, type ActorRefFrom } from 'xstate'
import { DEFAULT_TEXT_SIZE, TEXT_LINE_HEIGHT } from '../text/blocks'
import type { viewportMachine } from '../viewport'
import { CLICK_SLOP, movedPast, type ToolEvent, type ToolPoint } from './contract'

type Viewport = ActorRefFrom<typeof viewportMachine>

const LINE = DEFAULT_TEXT_SIZE * TEXT_LINE_HEIGHT
/** The narrowest width a drag sets: a few characters. */
export const MIN_TEXT_WIDTH = 40

/** The box a drag from `start` to `end` gives: its width, one line tall, from the press's top-left. */
export function textBox(start: ToolPoint['world'], end: ToolPoint['world']) {
  const x = Math.min(start.x, end.x)
  return { x, y: start.y - LINE / 2, w: Math.max(MIN_TEXT_WIDTH, Math.abs(end.x - start.x)), h: LINE }
}

export const textTool = setup({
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
      context.viewport.send({ type: 'TEXT_DRAFT', box: textBox(context.start.world, event.at.world) })
    },
    placeDrawn: ({ context, event }) => {
      if (event.type !== 'tool.up' || !context.start) return
      const { x, y, w } = textBox(context.start.world, event.at.world)
      context.viewport.send({ type: 'TEXT_PLACE', at: { x, y }, width: w })
    },
    // The caret lands where the press was: the first line is centred on it.
    placeClick: ({ context, event }) => {
      if (event.type !== 'tool.up' || !context.start) return
      context.viewport.send({ type: 'TEXT_PLACE', at: { x: context.start.world.x, y: context.start.world.y - LINE / 2 }, width: null })
    },
    clearDraft: ({ context }) => context.viewport.send({ type: 'TEXT_DRAFT', box: null }),
  },
}).createMachine({
  id: 'textTool',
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
