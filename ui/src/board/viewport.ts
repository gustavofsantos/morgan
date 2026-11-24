// Viewport: which part of the infinite board is on screen, and the gestures that move it.
// screen = world * scale + (x, y). The machine owns only the view; the DOM applies it.
import { assign, emit, setup } from 'xstate'

export type View = { x: number; y: number; scale: number }
export type Tool = 'pointer' | 'hand' | 'doc' | 'postit' | 'todo' | 'session' | 'terminal' | 'connection' | 'comment' | 'shape' | 'text'
/** The tools that place a node on a canvas click, named by the kind they place. */
export type CreationKind = 'doc' | 'postit' | 'todo' | 'session' | 'terminal'
export const isCreationTool = (tool: Tool): tool is CreationKind => tool === 'doc' || tool === 'postit' || tool === 'todo' || tool === 'session' || tool === 'terminal'

/** A shape being drawn or about to be placed (#155), in world units. */
export type ShapeDraft = { shape: string; x: number; y: number; w: number; h: number }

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
  /** The Hand tool's drag (interaction/tools.ts), in screen pixels. */
  | { type: 'PAN_BY'; dx: number; dy: number }
  | { type: 'CANVAS_CLICK'; px: number; py: number }
  | { type: 'RESET_ZOOM'; px: number; py: number }
  | { type: 'ESCAPE' }
  | { type: 'SET_VIEW'; view: View }
  | { type: 'SELECT_TOOL'; tool: Tool }
  /** The Shape tool with this type: what the toolbar's picker chooses, and what R reuses. */
  | { type: 'SELECT_SHAPE'; shape: string }
  /** The Shape tool's drag in progress (the draft the canvas shows), or null when it ends. */
  | { type: 'SHAPE_DRAFT'; box: { x: number; y: number; w: number; h: number } | null }
  | { type: 'SHAPE_PLACE'; box: { x: number; y: number; w: number; h: number } }
  /** The Text tool's width being dragged out (#157), or null when it ends. */
  | { type: 'TEXT_DRAFT'; box: { x: number; y: number; w: number; h: number } | null }
  /** Places a text item with its top-left at `at`, wrapping at `width` when one was dragged. */
  | { type: 'TEXT_PLACE'; at: { x: number; y: number }; width: number | null }
  | { type: 'SPACE_DOWN' }
  | { type: 'SPACE_UP' }
  | { type: 'SPACE_CANCEL' }
  /** A press panned while Space was down: Space is held, not tapped. */
  | { type: 'SPACE_USED' }

/** `shape` is the last type used: the Shape tool draws it. */
type Context = { view: View; tool: Tool; spaceHeld: boolean; shape: string; shapeDraft: ShapeDraft | null; textDraft: Box | null }

type Box = { x: number; y: number; w: number; h: number }

const SPACE_TAP_MS = 220

export const viewportMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Events,
    emitted: {} as
      | { type: 'placeNode'; kind: CreationKind; x: number; y: number }
      | { type: 'placeShape'; shape: string; x: number; y: number; w: number; h: number }
      | { type: 'placeText'; at: { x: number; y: number }; width: number | null }
      | { type: 'spaceTap' },
    input: {} as { view: View },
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
    panBy: assign(({ context, event }) => {
      if (event.type !== 'PAN_BY') return {}
      return { view: { ...context.view, x: context.view.x + event.dx, y: context.view.y + event.dy } }
    }),
    selectTool: assign(({ event }) => (event.type === 'SELECT_TOOL' ? { tool: event.tool } : {})),
    selectShape: assign(({ event }) => (event.type === 'SELECT_SHAPE' ? { tool: 'shape' as const, shape: event.shape, shapeDraft: null } : {})),
    draftShape: assign(({ context, event }) => (event.type === 'SHAPE_DRAFT' ? { shapeDraft: event.box && { shape: context.shape, ...event.box } } : {})),
    placeShape: emit(({ context, event }) => {
      if (event.type !== 'SHAPE_PLACE') throw new Error('Shape placement requires a box')
      return { type: 'placeShape', shape: context.shape, ...event.box }
    }),
    placeText: emit(({ event }) => {
      if (event.type !== 'TEXT_PLACE') throw new Error('Text placement requires a point')
      return { type: 'placeText', at: event.at, width: event.width }
    }),
    releaseSpace: assign({ spaceHeld: false }),
  },
}).createMachine({
  id: 'viewport',
  context: ({ input }) => ({ view: input.view, tool: 'pointer', spaceHeld: false, shape: 'rectangle', shapeDraft: null, textDraft: null }),
  on: {
    WHEEL: { actions: 'wheel' },
    PAN_BY: { actions: 'panBy' },
    RESET_ZOOM: { actions: assign(({ context, event }) => (event.type === 'RESET_ZOOM' ? { view: zoomAt(context.view, 1 / context.view.scale, event.px, event.py) } : {})) },
    SET_VIEW: { actions: assign(({ event }) => ({ view: event.view })) },
    SELECT_TOOL: { actions: ['selectTool', assign({ shapeDraft: null, textDraft: null })] },
    SELECT_SHAPE: { actions: 'selectShape' },
    SHAPE_DRAFT: { guard: ({ context }) => context.tool === 'shape', actions: 'draftShape' },
    // Placing returns to the Pointer, as the other creation tools do.
    SHAPE_PLACE: { guard: ({ context }) => context.tool === 'shape', actions: ['placeShape', assign({ tool: 'pointer', shapeDraft: null })] },
    TEXT_DRAFT: { guard: ({ context }) => context.tool === 'text', actions: assign(({ event }) => ({ textDraft: event.box })) },
    TEXT_PLACE: { guard: ({ context }) => context.tool === 'text', actions: ['placeText', assign({ tool: 'pointer', textDraft: null })] },
    ESCAPE: { actions: assign({ tool: 'pointer', shapeDraft: null, textDraft: null }) },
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
            SPACE_USED: 'held',
            SPACE_UP: { target: 'idle', actions: ['releaseSpace', emit({ type: 'spaceTap' })] },
          },
        },
        held: {
          on: { SPACE_UP: { target: 'idle', actions: 'releaseSpace' } },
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
