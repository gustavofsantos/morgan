// Viewport: which part of the infinite board is on screen, and the gestures that move it.
// screen = world * scale + (x, y). The machine owns only the view; the DOM applies it.
import { assign, emit, setup } from 'xstate'

export type View = { x: number; y: number; scale: number }
export type Tool = 'pointer' | 'hand' | 'doc' | 'postit' | 'session' | 'connection' | 'comment'
/** The tools that place a node on a canvas click. */
export const isCreationTool = (tool: Tool): tool is 'doc' | 'postit' | 'session' => tool === 'doc' || tool === 'postit' || tool === 'session'
/** What the press landed on: empty canvas, or something on the board. */
export type PressTarget = 'canvas' | 'node' | 'connection'

export const MIN_SCALE = 0.1
export const MAX_SCALE = 4
/** Wheel delta → zoom factor. Pinch on a trackpad arrives as small ctrl+wheel deltas. */
const ZOOM_SPEED = 0.01

export function screenToWorld(view: View, px: number, py: number) {
  return { x: (px - view.x) / view.scale, y: (py - view.y) / view.scale }
}

export function zoomAt(view: View, factor: number, px: number, py: number): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor))
  const world = screenToWorld(view, px, py)
  return { scale, x: px - world.x * scale, y: py - world.y * scale }
}

type Events =
  | { type: 'WHEEL'; dx: number; dy: number; zoom: boolean; px: number; py: number }
  | { type: 'POINTER_DOWN'; px: number; py: number; button: number; target: PressTarget; shift?: boolean }
  | { type: 'POINTER_MOVE'; px: number; py: number }
  | { type: 'CANVAS_CLICK'; px: number; py: number }
  | { type: 'RESET_ZOOM'; px: number; py: number }
  | { type: 'ESCAPE' }
  | { type: 'SET_VIEW'; view: View }
  | { type: 'POINTER_UP' }
  | { type: 'POINTER_CANCEL' }
  | { type: 'SELECT_TOOL'; tool: Tool }
  | { type: 'SPACE_DOWN' }
  | { type: 'SPACE_UP' }
  | { type: 'SPACE_CANCEL' }

type Context = { view: View; tool: Tool; spaceHeld: boolean; last: { px: number; py: number } }

const MIDDLE_BUTTON = 1
const SPACE_TAP_MS = 220

export const viewportMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Events,
    emitted: {} as
      | { type: 'placeNode'; kind: 'doc' | 'postit' | 'session'; x: number; y: number }
      | { type: 'spaceTap' },
    input: {} as { view: View },
  },
  guards: {
    startsPan: ({ context, event }) => {
      if (event.type !== 'POINTER_DOWN') return false
      if (event.button === MIDDLE_BUTTON) return true
      if (event.button !== 0) return false
      // With the Pointer tool a drag on empty canvas draws a marquee (#152); the Comment tool keeps
      // drag-to-pan so a target is always in reach (docs/design.md, "Comment Tool").
      return context.tool === 'hand' || context.spaceHeld || (context.tool === 'comment' && event.target === 'canvas')
    },
  },
  actions: {
    placeNode: emit(({ context, event }) => {
      if (event.type !== 'CANVAS_CLICK' || !isCreationTool(context.tool)) {
        throw new Error('Node placement requires a creation tool and a canvas click')
      }
      return { type: 'placeNode', kind: context.tool, ...screenToWorld(context.view, event.px, event.py) }
    }),
    wheel: assign(({ context, event }) => {
      if (event.type !== 'WHEEL') return {}
      const view = event.zoom
        ? zoomAt(context.view, Math.exp(-event.dy * ZOOM_SPEED), event.px, event.py)
        : { ...context.view, x: context.view.x - event.dx, y: context.view.y - event.dy }
      return { view }
    }),
    grab: assign(({ event }) => (event.type === 'POINTER_DOWN' ? { last: { px: event.px, py: event.py } } : {})),
    drag: assign(({ context, event }) => {
      if (event.type !== 'POINTER_MOVE') return {}
      const view = {
        ...context.view,
        x: context.view.x + event.px - context.last.px,
        y: context.view.y + event.py - context.last.py,
      }
      return { view, last: { px: event.px, py: event.py } }
    }),
    selectTool: assign(({ event }) => (event.type === 'SELECT_TOOL' ? { tool: event.tool } : {})),
    releaseSpace: assign({ spaceHeld: false }),
  },
}).createMachine({
  id: 'viewport',
  context: ({ input }) => ({ view: input.view, tool: 'pointer', spaceHeld: false, last: { px: 0, py: 0 } }),
  on: {
    WHEEL: { actions: 'wheel' },
    RESET_ZOOM: { actions: assign(({ context, event }) => (event.type === 'RESET_ZOOM' ? { view: zoomAt(context.view, 1 / context.view.scale, event.px, event.py) } : {})) },
    SET_VIEW: { actions: assign(({ event }) => ({ view: event.view })) },
    SELECT_TOOL: { actions: 'selectTool' },
    ESCAPE: { actions: assign({ tool: 'pointer' }) },
    CANVAS_CLICK: {
      guard: ({ context }) => !context.spaceHeld && isCreationTool(context.tool),
      actions: ['placeNode', assign({ tool: 'pointer' })],
    },
  },
  type: 'parallel',
  states: {
    space: {
      initial: 'idle',
      on: { SPACE_CANCEL: { target: '.idle', actions: 'releaseSpace' } },
      states: {
        idle: {
          on: { SPACE_DOWN: { target: 'pressed', actions: assign({ spaceHeld: true }) } },
        },
        pressed: {
          after: { [SPACE_TAP_MS]: 'held' },
          on: {
            POINTER_DOWN: { guard: 'startsPan', target: 'held' },
            SPACE_UP: { target: 'idle', actions: ['releaseSpace', emit({ type: 'spaceTap' })] },
          },
        },
        held: {
          on: { SPACE_UP: { target: 'idle', actions: 'releaseSpace' } },
        },
      },
    },
    gesture: {
      initial: 'idle',
      states: {
        idle: {
          on: { POINTER_DOWN: { guard: 'startsPan', target: 'panning', actions: 'grab' } },
        },
        panning: {
          on: {
            POINTER_MOVE: { actions: 'drag' },
            POINTER_UP: 'idle',
            POINTER_CANCEL: 'idle',
          },
        },
      },
    },
  },
})

/** The view each board was last left at, kept in memory for this session. */
const leftViews = new Map<string, View>()

export function leftView(boardId: string): View | undefined {
  return leftViews.get(boardId)
}

export function rememberLeftView(boardId: string, view: View): void {
  leftViews.set(boardId, view)
}
