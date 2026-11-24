// The warning before quitting while a session runs, or a terminal runs a program other than its
// shell (#186). The shell holds the quit back and says so with an event naming both; the user either
// keeps the app open or confirms, and the shell then stops the runs, marks their sessions
// Interrupted, stops every terminal and exits. Nothing resumes by itself at the next launch.
//
//   idle ─(quit held back)→ asking ─KEEP→ idle
//                              └─QUIT→ quitting (the app exits; a failure returns to asking)
import { assign, fromCallback, fromPromise, setup } from 'xstate'

/** A terminal whose program a quit would stop. */
export type BusyTerminal = { id: string; title: string; program: string }
/** What the shell says when it holds a quit back: the active agent runs and the busy terminals. */
export type QuitHold = { runs: number; terminals: BusyTerminal[] }

export type QuitGuardInput = {
  /** Calls `handler` each time the shell holds a quit back. */
  listen: (handler: (held: QuitHold) => void) => () => void
  quit: () => Promise<unknown>
}
type Context = QuitGuardInput & { held: QuitHold; error: string }
type Events = { type: 'HELD'; held: QuitHold } | { type: 'KEEP' } | { type: 'QUIT' }

const NOTHING: QuitHold = { runs: 0, terminals: [] }

export const quitGuardMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as QuitGuardInput },
  actors: {
    hear: fromCallback<Events, Pick<QuitGuardInput, 'listen'>>(({ input, sendBack }) => input.listen((held) => sendBack({ type: 'HELD', held }))),
    quit: fromPromise<unknown, Pick<QuitGuardInput, 'quit'>>(({ input }) => input.quit()),
  },
}).createMachine({
  id: 'quitGuard',
  context: ({ input }) => ({ ...input, held: NOTHING, error: '' }),
  invoke: { src: 'hear', input: ({ context }) => ({ listen: context.listen }) },
  initial: 'idle',
  on: { HELD: { target: '.asking', actions: assign({ held: ({ event }) => event.held, error: '' }) } },
  states: {
    idle: {},
    asking: { on: { KEEP: 'idle', QUIT: 'quitting' } },
    quitting: {
      invoke: {
        src: 'quit',
        input: ({ context }) => ({ quit: context.quit }),
        onError: { target: 'asking', actions: assign({ error: ({ event }) => (typeof event.error === 'string' ? event.error : 'Morgan could not stop everything.') }) },
      },
    },
  },
})
