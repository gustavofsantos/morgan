// A terminal core that plays back a recorded session, for Storybook and unit tests: no process, no
// PTY. A recording is the frames the real core would stream after attach. Input is kept, so a test
// can see what the view sent, and a recording can react to it (the `echo` option).
import { DEFAULT_GRID, type Attachment, type Grid, type TerminalCore, type TerminalInfo, type TerminalPreview } from './core'
import type { TerminalFrame } from './frames'

export type FakeTerminalOptions = {
  info?: Partial<TerminalInfo>
  /** Frames sent right after the snapshot, as soon as the view attaches. */
  frames?: TerminalFrame[]
  /** Frames sent for each input the view makes. */
  reply?: (data: string) => TerminalFrame[]
  /** `start` refuses with this message (a folder that vanished). */
  startError?: string
  /** `start` never answers: the terminal stays on "Starting…". */
  startNever?: boolean
  preview?: TerminalPreview
  /** The screen the row saved, for a terminal that ended before the view mounted; null when none was. */
  screen?: string | null
  /** Frames a view gets once the terminal was restarted (a fresh shell). */
  afterRestart?: TerminalFrame[]
}

export type FakeTerminal = TerminalCore & {
  inputs: string[]
  resizes: Grid[]
  starts: Grid[]
  links: string[]
  acks: number[]
  detached: () => number
  /** Sends a frame to the attached views, as the core does when the program writes. */
  push: (frame: TerminalFrame) => void
}

export const text = (value: string): Uint8Array => new TextEncoder().encode(value)
export const output = (value: string): TerminalFrame => ({ kind: 'output', bytes: text(value) })
export const snapshot = (value: string): TerminalFrame => ({ kind: 'snapshot', bytes: text(value) })

export function fakeTerminalCore(options: FakeTerminalOptions = {}): FakeTerminal {
  let info: TerminalInfo = { id: 'terminal-1', folder: '/home/jun/code/storefront', title: 'storefront', ...DEFAULT_GRID, state: 'new', ...options.info }
  const sinks = new Set<(frame: TerminalFrame) => void>()
  // A start after any attach, or on an ended terminal, is a restart: the view gets `afterRestart`.
  let restarted = false
  let attached = false
  const fake: FakeTerminal = {
    inputs: [], resizes: [], starts: [], links: [], acks: [],
    detached: () => detaches,
    push: (frame) => sinks.forEach((sink) => sink(frame)),
    info: () => Promise.resolve(info),
    start: (_id, grid) => {
      fake.starts.push(grid)
      if (options.startNever) return new Promise(() => undefined)
      if (options.startError) return Promise.reject(new Error(options.startError))
      restarted = restarted || attached || info.state === 'exited' || info.state === 'stopped_by_quit'
      info = { ...info, ...grid, state: 'running', exit_code: null }
      return Promise.resolve(info)
    },
    input: (_id, data) => {
      fake.inputs.push(data)
      options.reply?.(data).forEach(fake.push)
    },
    resize: (_id, grid) => { fake.resizes.push(grid) },
    stop: () => Promise.resolve((info = { ...info, state: 'exited', exit_code: 1 })),
    preview: () => Promise.resolve(options.preview ?? { title: info.title, lines: [] }),
    screen: () => Promise.resolve(options.screen ?? null),
    openLink: (url) => { fake.links.push(url); return Promise.resolve() },
    attach(_id, onFrame): Attachment {
      sinks.add(onFrame)
      attached = true
      queueMicrotask(() => {
        onFrame(snapshot(''))
        ;(restarted ? options.afterRestart : options.frames)?.forEach(onFrame)
      })
      return {
        ack: (chunks) => fake.acks.push(chunks),
        detach: () => { sinks.delete(onFrame); detaches++ },
      }
    },
  }
  let detaches = 0
  return fake
}
