// The warning before quitting while a session runs. The shell holds the quit back and says so with
// an event; the user either keeps the app open or confirms, and the shell then stops the runs,
// marks their sessions Interrupted, and exits. Nothing resumes by itself at the next launch.
//
//   idle ─(quit held back)→ asking ─KEEP→ idle
//                              └─QUIT→ quitting (the app exits; a failure returns to asking)
import { assign, fromCallback, fromPromise, setup } from 'xstate'

export type QuitGuardInput = {
  /** Calls `handler` with the number of running sessions each time the shell holds a quit back. */
  listen: (handler: (running: number) => void) => () => void
  quit: () => Promise<unknown>
}
type Context = QuitGuardInput & { running: number; error: string }
type Events = { type: 'HELD'; running: number } | { type: 'KEEP' } | { type: 'QUIT' }

export const quitGuardMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as QuitGuardInput },
  actors: {
    hear: fromCallback<Events, Pick<QuitGuardInput, 'listen'>>(({ input, sendBack }) => input.listen((running) => sendBack({ type: 'HELD', running }))),
    quit: fromPromise<unknown, Pick<QuitGuardInput, 'quit'>>(({ input }) => input.quit()),
  },
}).createMachine({
  id: 'quitGuard',
  context: ({ input }) => ({ ...input, running: 0, error: '' }),
  invoke: { src: 'hear', input: ({ context }) => ({ listen: context.listen }) },
  initial: 'idle',
  on: { HELD: { target: '.asking', actions: assign({ running: ({ event }) => event.running, error: '' }) } },
  states: {
    idle: {},
    asking: { on: { KEEP: 'idle', QUIT: 'quitting' } },
    quitting: {
      invoke: {
        src: 'quit',
        input: ({ context }) => ({ quit: context.quit }),
        onError: { target: 'asking', actions: assign({ error: ({ event }) => (typeof event.error === 'string' ? event.error : 'Morgan could not stop the session.') }) },
      },
    },
  },
})
