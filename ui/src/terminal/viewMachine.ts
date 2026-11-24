// A terminal's view on the board (#184), as one XState machine: boot (xterm.js and the row), start
// the shell if it never ran, attach (snapshot, then live bytes), and keep the view in step with the
// zoom, the node's size and focus. The process belongs to the core and keeps running while the view
// is unmounted; this machine only attaches and detaches. xterm.js sits behind `Surface`.
//
// How it ends (#186): the exit arrives as a frame (`ended`), or the view mounts on a terminal that
// ended before (`restoring`: the screen the row saved). Either way the last screen stays, dimmed,
// and RESTART starts a new shell in the same folder, which replaces it. A process is never revived.
import { assign, enqueueActions, sendTo, setup } from 'xstate'
import type { Grid, TerminalCore, TerminalInfo } from './core'
import type { TerminalFrame } from './frames'
import { fitGrid, fontSizeFor, sameGrid, type Size } from './grid'
import { attach, boot, lastScreen, start, watchZoom, type LoadSurface } from './viewActors'
import type { Surface } from './xtermSurface'
import type { ZoomStore } from './zoom'

export type { LoadSurface } from './viewActors'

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
  /** The terminal ended before a screen was saved (a crash right after it started). */
  noScreen: boolean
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
  | { type: 'RESTART' }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What a stream's end means to the person, when it was not the program exiting. */
const CLOSED_TEXT = 'The connection to the terminal ended.'

export const EMPTY_BOX: Size = { w: 0, h: 0 }

/** How a terminal that ended before the view mounted ended, as far as its row says (no signal name). */
const savedExit = (info: TerminalInfo): Exit | null => (info.state === 'exited' && info.exit_code != null ? { code: info.exit_code, signal: null } : null)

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
  actors: { boot, start, lastScreen, attach, watchZoom },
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
    // The screen the row saved (escape sequences, colours and all), or note that there is none.
    writeLast: enqueueActions(({ context, event, enqueue }) => {
      const screen = (event as { output?: string | null }).output ?? null
      if (screen === null) enqueue.assign({ noScreen: true })
      else enqueue(() => context.surface?.write(new TextEncoder().encode(screen)))
    }),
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
    info: null, grid: { cols: 80, rows: 24 }, title: '', exit: null, noScreen: false, error: '', bells: 0,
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
          id: context.id, core: context.core, element: context.element, loadSurface: context.loadSurface,
          fontSize: fontSizeFor(effectiveScale(context)),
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
          { target: 'restoring', actions: assign(({ event }) => ({ info: event.output.info, surface: event.output.surface, title: event.output.info.title, grid: { cols: event.output.info.cols, rows: event.output.info.rows }, exit: savedExit(event.output.info) })) },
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
    // A terminal that ended before this view mounted: the screen the row saved.
    restoring: {
      invoke: { src: 'lastScreen', input: ({ context }) => ({ core: context.core, id: context.id }), onDone: { target: 'ended', actions: 'writeLast' }, onError: 'ended' },
      on: { PROPS: { actions: ['syncSurface', 'takeProps'] } },
    },
    // The program ended (or the app was quit under it): the last screen stays until a restart.
    ended: {
      on: {
        PROPS: { actions: ['syncSurface', 'takeProps'] },
        RESTART: { target: 'starting', actions: [({ context }) => context.surface?.reset(), assign({ exit: null, noScreen: false, error: '' })] },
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
