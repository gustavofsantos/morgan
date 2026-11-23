// "New terminal" (#182): ask for the folder (the last terminal's, else home), create the row, then
// hand the row and the spot to the board, which writes the node like any record. Starting the
// process is the view's job (#183, #184).
import { assign, emit, fromPromise, setup } from 'xstate'
import { createTerminal, terminalDefaults, type TerminalInfo } from './core'

export type Point = { x: number; y: number }

/** The core calls the machine makes; tests and stories pass their own. */
export type NewTerminalCalls = {
  defaults: () => Promise<{ folder: string }>
  create: (folder: string) => Promise<TerminalInfo>
}

type Context = { calls: NewTerminalCalls; at: Point; folder: string; error: string }
type Input = { calls?: NewTerminalCalls } | undefined
type Events = { type: 'OPEN'; at: Point } | { type: 'CHANGE'; folder: string } | { type: 'SUBMIT' } | { type: 'CANCEL' }

const CORE: NewTerminalCalls = { defaults: terminalDefaults, create: createTerminal }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const newTerminalMachine = setup({
  types: {
    context: {} as Context,
    input: undefined as Input,
    events: {} as Events,
    emitted: {} as { type: 'created'; terminal: TerminalInfo; at: Point },
  },
  actors: {
    defaults: fromPromise<{ folder: string }, NewTerminalCalls>(({ input }) => input.defaults()),
    create: fromPromise<TerminalInfo, { calls: NewTerminalCalls; folder: string }>(({ input }) => input.calls.create(input.folder)),
  },
}).createMachine({
  id: 'newTerminal',
  context: ({ input }) => ({ calls: input?.calls ?? CORE, at: { x: 0, y: 0 }, folder: '', error: '' }),
  initial: 'closed',
  states: {
    closed: {
      on: { OPEN: { target: 'loading', actions: assign(({ event }) => ({ at: event.at, folder: '', error: '' })) } },
    },
    loading: {
      invoke: {
        src: 'defaults',
        input: ({ context }) => context.calls,
        onDone: { target: 'asking', actions: assign(({ event }) => ({ folder: event.output.folder })) },
        // No default: the person types one.
        onError: { target: 'asking' },
      },
      on: { CANCEL: 'closed' },
    },
    asking: {
      on: {
        CHANGE: { actions: assign(({ event }) => ({ folder: event.folder, error: '' })) },
        SUBMIT: { guard: ({ context }) => context.folder.trim() !== '', target: 'creating' },
        CANCEL: 'closed',
      },
    },
    creating: {
      invoke: {
        src: 'create',
        input: ({ context }) => ({ calls: context.calls, folder: context.folder.trim() }),
        onDone: { target: 'closed', actions: emit(({ context, event }) => ({ type: 'created' as const, terminal: event.output, at: context.at })) },
        onError: { target: 'asking', actions: assign(({ event }) => ({ error: errorText(event.error) })) },
      },
    },
  },
})
