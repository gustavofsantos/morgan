// A terminal's view on the board (#184), as one XState machine: boot (xterm.js and the row), start
// the shell if it never ran, attach (snapshot, then live bytes), and keep the view in step with the
// zoom, the node's size and focus. The process belongs to the core and keeps running while the view
// is unmounted; this machine only attaches and detaches. xterm.js sits behind `Surface`.
import { assign, enqueueActions, fromCallback, fromPromise, sendTo, setup } from 'xstate'
import type { Attachment, Grid, TerminalCore, TerminalInfo } from './core'
import type { TerminalFrame } from './frames'
import { fitGrid, fontSizeFor, sameGrid, type Size } from './grid'
import type { Surface, SurfaceHandlers } from './xtermSurface'
import type { ZoomStore } from './zoom'

/** Creates the xterm.js surface in `element`. Real: lazy-loaded xterm.js; tests: a fake. */
export type LoadSurface = (request: { element: HTMLElement; grid: Grid; fontSize: number }, handlers: SurfaceHandlers) => Promise<Surface>

/** `onLeave` hands the focus back to the board (the leave key was pressed). */
export type ViewInput = { id: string; core: TerminalCore; zoom: ZoomStore; loadSurface: LoadSurface; onLeave: () => void }

type Exit = { code: number; signal: string | null }
type Context = ViewInput & {
  surface: Surface | null
  element: HTMLElement | null
  box: Size
  scale: number
  fullscreen: boolean
  entered: boolean
  info: TerminalInfo | null
  grid: Grid
  title: string
  exit: Exit | null
  error: string
  /** Counts bells; the node flashes its border once for each. */
  bells: number
}

export type ViewEvent =
  | { type: 'PROPS'; element: HTMLElement; box: Size; entered: boolean }
  | { type: 'ZOOM'; scale: number }
  | { type: 'FULLSCREEN'; on: boolean; box: Size }
  | { type: 'FRAME'; frame: TerminalFrame }
  | { type: 'WRITTEN' }
  | { type: 'DATA'; data: string; binary: boolean }
  | { type: 'TITLE'; title: string }
  | { type: 'BELL' }
  | { type: 'LINK'; url: string }
  | { type: 'LEAVE' }
  | { type: 'CLOSED'; error?: unknown }
  | { type: 'RETRY' }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What a stream's end means to the person, when it was not the program exiting. */
const CLOSED_TEXT = 'The connection to the terminal ended.'

export const EMPTY_BOX: Size = { w: 0, h: 0 }

/** The zoom the font follows: full screen is not under the board's scale. */
export const effectiveScale = (context: Pick<Context, 'scale' | 'fullscreen'>) => (context.fullscreen ? 1 : context.scale)

/** The grid that fits the box at the current font (cells measured on screen, converted to world pixels). */
function fitted(context: Context, surface: Surface): Grid {
  const cell = surface.cell()
  const scale = effectiveScale(context)
  return fitGrid(context.box, { w: cell.w / scale, h: cell.h / scale })
}

type Plan = { assign: (values: Partial<Context>) => void } & ((action: () => void) => void)

/** Resizes the surface and tells the PTY when the node's box fits another grid. */
function planRefit(context: Context, enqueue: Plan) {
  const { surface, core, id } = context
  if (!surface || context.box.w === 0) return
  const grid = fitted(context, surface)
  if (sameGrid(grid, context.grid)) return
  enqueue.assign({ grid })
  enqueue(() => surface.resize(grid))
  // Only a running terminal has a PTY to tell.
  if (context.exit === null) enqueue(() => core.resize(id, grid))
}

export const terminalViewMachine = setup({
  types: { context: {} as Context, input: {} as ViewInput, events: {} as ViewEvent },
  actors: {
    boot: fromPromise<{ info: TerminalInfo; surface: Surface }, { context: Context; handlers: SurfaceHandlers }>(async ({ input: { context, handlers } }) => {
      const { id, core, element } = context
      if (!element) throw new Error('the terminal has no place on the board')
      const info = await core.info(id)
      const grid = { cols: info.cols, rows: info.rows }
      const surface = await context.loadSurface({ element, grid, fontSize: fontSizeFor(effectiveScale(context)) }, handlers)
      return { info, surface }
    }),
    start: fromPromise<TerminalInfo, { core: TerminalCore; id: string; grid: Grid }>(({ input }) => input.core.start(input.id, input.grid)),
    last: fromPromise<string[], { core: TerminalCore; id: string }>(({ input }) => input.core.preview(input.id).then((preview) => preview.lines)),
    attach: fromCallback<{ type: 'ACK' }, { core: TerminalCore; id: string }, { type: 'FRAME'; frame: TerminalFrame } | { type: 'CLOSED'; error?: unknown }>(({ input, sendBack, receive }) => {
      const attachment: Attachment = input.core.attach(input.id, (frame) => sendBack({ type: 'FRAME', frame }), (error) => sendBack({ type: 'CLOSED', error }))
      receive(() => attachment.ack(1))
      return attachment.detach
    }),
    watchZoom: fromCallback<{ type: 'NONE' }, { zoom: ZoomStore }, { type: 'ZOOM'; scale: number }>(({ input, sendBack }) => {
      const read = () => {
        const { scale, settled } = input.zoom.getSnapshot()
        if (settled) sendBack({ type: 'ZOOM', scale })
      }
      read()
      return input.zoom.subscribe(read)
    }),
  },
  actions: {
    takeProps: assign(({ event }) => (event.type === 'PROPS' ? { element: event.element, box: event.box, entered: event.entered } : {})),
    // Writing into the surface: a snapshot redraws, output is acknowledged once xterm.js parsed it.
    paint: ({ context, event, self }) => {
      if (event.type !== 'FRAME' || !context.surface) return
      const { frame } = event
      if (frame.kind === 'snapshot') {
        context.surface.reset()
        context.surface.write(frame.bytes)
      } else if (frame.kind === 'output') context.surface.write(frame.bytes, () => self.send({ type: 'WRITTEN' }))
      else if (frame.kind === 'resized') context.surface.resize({ cols: frame.cols, rows: frame.rows })
    },
    adoptResize: assign(({ event }) => (event.type === 'FRAME' && event.frame.kind === 'resized' ? { grid: { cols: event.frame.cols, rows: event.frame.rows } } : {})),
    takeExit: assign(({ event }) => (event.type === 'FRAME' && event.frame.kind === 'exited' ? { exit: { code: event.frame.code, signal: event.frame.signal } } : {})),
    sendInput: ({ context, event }) => {
      if (event.type === 'DATA') context.core.input(context.id, event.data, event.binary)
    },
    writeLast: ({ context, event }) => {
      const lines = (event as { output?: string[] }).output ?? []
      if (lines.length) context.surface?.write(new TextEncoder().encode(lines.join('\r\n')))
    },
    openLink: ({ context, event }) => {
      if (event.type === 'LINK') void context.core.openLink(event.url).catch(() => undefined)
    },
    // Props, zoom, full screen: keep the focus, the font and the grid in step with the node.
    syncSurface: enqueueActions(({ context, event, enqueue }) => {
      const { surface } = context
      if (!surface) return
      if (event.type === 'PROPS' && event.entered !== context.entered) enqueue(() => (event.entered ? surface.focus() : surface.blur()))
    }),
    // The font follows the zoom and nothing else: zooming never resizes the PTY.
    applyFont: ({ context }) => context.surface?.setFontSize(fontSizeFor(effectiveScale(context))),
    // The grid follows the node's box: one resize per gesture, because the node's size changes on release.
    refit: enqueueActions(({ context, enqueue }) => planRefit(context, enqueue)),
    // A props change is a new box only when the node's size changed; entering or selecting is not.
    takePropsAndFit: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'PROPS') return
      const resized = event.box.w !== context.box.w || event.box.h !== context.box.h
      enqueue.assign({ element: event.element, box: event.box, entered: event.entered })
      if (resized) planRefit({ ...context, box: event.box }, enqueue)
    }),
  },
  guards: {
    neverStarted: ({ event }) => (event as { output?: { info: TerminalInfo } }).output?.info.state === 'new',
    running: ({ event }) => (event as { output?: { info: TerminalInfo } }).output?.info.state === 'running',
  },
}).createMachine({
  id: 'terminalView',
  context: ({ input }) => ({
    ...input, surface: null, element: null, box: EMPTY_BOX, scale: 1, fullscreen: false, entered: false,
    info: null, grid: { cols: 80, rows: 24 }, title: '', exit: null, error: '', bells: 0,
  }),
  invoke: { id: 'watchZoom', src: 'watchZoom', input: ({ context }) => ({ zoom: context.zoom }) },
  on: {
    // Title, bell, links and the leave key work whenever the surface exists.
    TITLE: { actions: assign(({ event }) => ({ title: event.title })) },
    BELL: { actions: assign({ bells: ({ context }) => context.bells + 1 }) },
    LINK: { actions: 'openLink' },
    LEAVE: { actions: ({ context }) => context.onLeave() },
    ZOOM: { guard: ({ context, event }) => event.scale !== context.scale, actions: [assign(({ event }) => ({ scale: event.scale })), 'applyFont'] },
    FULLSCREEN: { actions: [assign(({ event }) => ({ fullscreen: event.on, box: event.box })), 'applyFont', 'refit'] },
  },
  initial: 'waiting',
  states: {
    waiting: { on: { PROPS: { target: 'booting', actions: 'takeProps' } } },
    booting: {
      invoke: {
        src: 'boot',
        input: ({ context, self }) => ({
          context,
          handlers: {
            data: (data, binary) => self.send({ type: 'DATA', data, binary }),
            title: (title) => self.send({ type: 'TITLE', title }),
            bell: () => self.send({ type: 'BELL' }),
            leave: () => self.send({ type: 'LEAVE' }),
            link: (url) => self.send({ type: 'LINK', url }),
          },
        }),
        onDone: [
          { guard: 'neverStarted', target: 'starting', actions: assign(({ event }) => ({ info: event.output.info, surface: event.output.surface, title: event.output.info.title })) },
          { guard: 'running', target: 'attached', actions: assign(({ event }) => ({ info: event.output.info, surface: event.output.surface, title: event.output.info.title, grid: { cols: event.output.info.cols, rows: event.output.info.rows } })) },
          { target: 'restoring', actions: assign(({ event }) => ({ info: event.output.info, surface: event.output.surface, title: event.output.info.title, grid: { cols: event.output.info.cols, rows: event.output.info.rows } })) },
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({ error: errorText(event.error) })) },
      },
      on: { PROPS: { actions: 'takeProps' } },
    },
    // The shell has never run: fit the grid to the node, then start it.
    starting: {
      entry: enqueueActions(({ context, enqueue }) => {
        const { surface } = context
        if (!surface) return
        const grid = fitted(context, surface)
        surface.resize(grid)
        enqueue.assign({ grid })
      }),
      invoke: {
        src: 'start',
        input: ({ context }) => ({ core: context.core, id: context.id, grid: context.grid }),
        onDone: { target: 'attached', actions: assign(({ event }) => ({ info: event.output })) },
        onError: { target: 'failed', actions: assign(({ event }) => ({ error: errorText(event.error) })) },
      },
      on: { PROPS: { actions: 'takeProps' } },
    },
    attached: {
      entry: ['applyFont', 'refit'],
      invoke: { id: 'attach', src: 'attach', input: ({ context }) => ({ core: context.core, id: context.id }) },
      on: {
        DATA: { actions: 'sendInput' },
        PROPS: { actions: ['syncSurface', 'takePropsAndFit'] },
        FRAME: [
          { guard: ({ event }) => event.frame.kind === 'exited', target: 'ended', actions: 'takeExit' },
          { actions: ['paint', 'adoptResize'] },
        ],
        WRITTEN: { actions: sendTo('attach', { type: 'ACK' }) },
        CLOSED: { target: 'failed', actions: assign({ error: CLOSED_TEXT }) },
      },
    },
    // A terminal that ended before this view mounted: its last lines, from the core.
    restoring: {
      invoke: { src: 'last', input: ({ context }) => ({ core: context.core, id: context.id }), onDone: { target: 'ended', actions: 'writeLast' }, onError: 'ended' },
      on: { PROPS: { actions: ['syncSurface', 'takeProps'] } },
    },
    // The program ended (or the app was quit under it): the last screen stays.
    ended: {
      on: {
        PROPS: { actions: ['syncSurface', 'takeProps'] },
        FRAME: { guard: ({ event }) => event.frame.kind === 'exited', actions: 'takeExit' },
      },
    },
    failed: {
      on: {
        PROPS: { actions: 'takeProps' },
        RETRY: { target: 'booting', actions: assign({ error: '', exit: null }) },
      },
    },
  },
})
