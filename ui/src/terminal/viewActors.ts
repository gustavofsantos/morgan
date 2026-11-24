// The terminal view machine's actors (#184, #186): the calls to the core and the streams it listens
// to. Kept apart from the machine so its states read on their own.
import { fromCallback, fromPromise } from 'xstate'
import type { Attachment, Grid, TerminalCore, TerminalInfo } from './core'
import type { TerminalFrame } from './frames'
import type { Surface, SurfaceHandlers } from './xtermSurface'
import type { ZoomStore } from './zoom'

/** Creates the xterm.js surface in `element`. Real: lazy-loaded xterm.js; tests: a fake. */
export type LoadSurface = (request: { element: HTMLElement; grid: Grid; fontSize: number }, handlers: SurfaceHandlers) => Promise<Surface>

type Call = { core: TerminalCore; id: string }
export type BootInput = Call & { element: HTMLElement | null; loadSurface: LoadSurface; fontSize: number; handlers: SurfaceHandlers }

/** The row, then the surface at the row's grid. */
export const boot = fromPromise<{ info: TerminalInfo; surface: Surface }, BootInput>(async ({ input }) => {
  const { id, core, element } = input
  if (!element) throw new Error('the terminal has no place on the board')
  const info = await core.info(id)
  const grid = { cols: info.cols, rows: info.rows }
  const surface = await input.loadSurface({ element, grid, fontSize: input.fontSize }, input.handlers)
  return { info, surface }
})

/** Starts (or restarts) the person's shell in the row's folder at `grid`. */
export const start = fromPromise<TerminalInfo, Call & { grid: Grid }>(({ input }) => input.core.start(input.id, input.grid))

/** The last screen of a terminal that ended before the view mounted; null when none was saved. */
export const lastScreen = fromPromise<string | null, Call>(({ input }) => input.core.screen(input.id))

/** The core's stream: the snapshot, then output, resizes and the exit. `ACK` acknowledges one chunk. */
export const attach = fromCallback<{ type: 'ACK' }, Call, { type: 'FRAME'; frame: TerminalFrame } | { type: 'CLOSED'; error?: unknown }>(({ input, sendBack, receive }) => {
  const attachment: Attachment = input.core.attach(input.id, (frame) => sendBack({ type: 'FRAME', frame }), (error) => sendBack({ type: 'CLOSED', error }))
  receive(() => attachment.ack(1))
  return attachment.detach
})

/** The board's zoom, once it settles. */
export const watchZoom = fromCallback<{ type: 'NONE' }, { zoom: ZoomStore }, { type: 'ZOOM'; scale: number }>(({ input, sendBack }) => {
  const read = () => {
    const { scale, settled } = input.zoom.getSnapshot()
    if (settled) sendBack({ type: 'ZOOM', scale })
  }
  read()
  return input.zoom.subscribe(read)
})
