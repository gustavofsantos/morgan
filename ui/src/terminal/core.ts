// The only module that talks to the core about terminals (#182, #183). The webview names a folder
// and a grid, never a program, arguments or environment: the core starts the person's own shell.
// `board/core.ts` stays the one module that calls the core for board data.
import { createContext } from 'react'
import { invokeCore, subscribeCore } from '../transport'
import { createCommandQueue, type CommandQueue } from './commandQueue'
import { decodeFrame, frameBytes, type TerminalFrame } from './frames'

/** A `terminals` row as the board sees it (#182). `state` is `new` until the view starts it. */
export type TerminalInfo = {
  id: string
  folder: string
  title: string
  cols: number
  rows: number
  state: 'new' | 'running' | 'exited' | 'stopped_by_quit'
  exit_code?: number | null
}

export type Grid = { cols: number; rows: number }

/** What the canvas paints for a terminal below 50% zoom. */
export type TerminalPreview = { title: string; lines: string[] }

/** The grid a new terminal gets: what its node's default size fits. */
export const DEFAULT_GRID: Grid = { cols: 80, rows: 24 }

/** The folder "New terminal" offers first: the last terminal's, else the home folder. */
export const terminalDefaults = () => invokeCore<{ folder: string }>('terminal_defaults')

/** Creates the row a terminal node points at, not started. Refuses a folder that does not exist. */
export const createTerminal = (folder: string) => invokeCore<TerminalInfo>('create_terminal', { folder, ...DEFAULT_GRID })

/** One view's stream: acknowledge output chunks as they are written; detach when done. */
export type Attachment = { ack: (chunks: number) => void; detach: () => void }

/** What a terminal view needs from the core. The real one calls Tauri (or the dev bridge); stories and tests pass a fake. */
export type TerminalCore = {
  info: (id: string) => Promise<TerminalInfo>
  /** Starts the person's shell in the row's folder. Refuses a terminal that is running. */
  start: (id: string, grid: Grid) => Promise<TerminalInfo>
  /** Text from the keyboard or paste; `binary` for xterm.js's binary strings (mouse reports). */
  input: (id: string, data: string, binary: boolean) => void
  resize: (id: string, grid: Grid) => void
  stop: (id: string) => Promise<TerminalInfo>
  preview: (id: string) => Promise<TerminalPreview>
  /** Opens a link in the default browser, through the core, never in the webview. */
  openLink: (url: string) => Promise<void>
  /** The snapshot first, then output, resizes and the exit, in order. `onClose` when the stream ends. */
  attach: (id: string, onFrame: (frame: TerminalFrame) => void, onClose: (error?: unknown) => void) => Attachment
}

const quiet = (call: Promise<unknown>) => {
  call.catch(() => undefined)
}

/** One ordered queue per terminal: keys and resizes must not overtake each other (commandQueue.ts). */
const queues = new Map<string, CommandQueue>()
function queueOf(id: string): CommandQueue {
  const existing = queues.get(id)
  if (existing) return existing
  const queue = createCommandQueue((command) =>
    command.kind === 'input'
      ? invokeCore('terminal_input', { terminalId: id, data: command.data, binary: command.binary })
      : invokeCore('terminal_resize', { terminalId: id, cols: command.cols, rows: command.rows }),
  )
  queues.set(id, queue)
  return queue
}

export const realTerminalCore: TerminalCore = {
  info: (id) => invokeCore<TerminalInfo>('terminal_info', { terminalId: id }),
  start: (id, grid) => invokeCore<TerminalInfo>('terminal_start', { terminalId: id, ...grid }),
  input: (id, data, binary) => queueOf(id).push({ kind: 'input', data, binary }),
  resize: (id, grid) => queueOf(id).push({ kind: 'resize', ...grid }),
  stop: (id) => invokeCore<TerminalInfo>('terminal_stop', { terminalId: id }),
  preview: (id) => invokeCore<TerminalPreview>('terminal_preview', { terminalId: id }),
  openLink: (url) => invokeCore<void>('terminal_open_link', { url }),
  attach(id, onFrame, onClose) {
    const subscriptionId = crypto.randomUUID()
    const stop = subscribeCore(
      'terminal_attach',
      { terminalId: id, subscriptionId },
      (message) => {
        const bytes = frameBytes(message)
        const frame = bytes && decodeFrame(bytes)
        if (frame) onFrame(frame)
      },
      onClose,
    )
    return {
      ack: (chunks) => quiet(invokeCore('terminal_ack', { subscriptionId, chunks })),
      detach: stop,
    }
  },
}

/** The core a terminal view uses; stories and tests provide a fake. */
export const TerminalCoreContext = createContext<TerminalCore>(realTerminalCore)

/** Links the core opens: web pages and mail, nothing a program could use to run something. */
export const isOpenableLink = (url: string) => /^(https?:\/\/|mailto:)/i.test(url.trim())
