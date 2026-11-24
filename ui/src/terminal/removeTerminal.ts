// Removing terminal nodes (#186): a terminal running a program other than its shell asks first
// ("Stop `claude` and remove the terminal?"); one at its prompt is removed and stopped at once.
// Removing archives the node (the board does that on `remove`, so it is undoable like any removal)
// and stops the process: SIGHUP, a short grace, then SIGKILL to its session. Undo brings the node
// back exited, with its last screen and Restart; a process is never revived.
//
//   idle ─REMOVE→ checking ─(nothing runs)→ idle, emitting `remove` and stopping the terminals
//                    └─(a program runs)→ asking ─CONFIRM→ idle (the same)
//                                           └─CANCEL→ idle
import { assign, emit, fromPromise, setup } from 'xstate'
import { stopTerminal, terminalPrograms, type TerminalProgram } from './core'

/** What the board asked to remove: its nodes and connections, as the ARCHIVE command names them. */
export type Removal = { nodeIds: readonly string[]; connectionIds: readonly string[] }

/** The core calls the machine makes; tests and stories pass their own. */
export type RemoveTerminalCalls = {
  programs: (ids: string[]) => Promise<TerminalProgram[]>
  stop: (id: string) => Promise<unknown>
}

type Context = { calls: RemoveTerminalCalls; removal: Removal | null; terminals: string[]; busy: TerminalProgram[] }
type Events = { type: 'REMOVE'; removal: Removal; terminals: string[] } | { type: 'CONFIRM' } | { type: 'CANCEL' }

const CORE: RemoveTerminalCalls = { programs: terminalPrograms, stop: stopTerminal }

/** "Stop `claude` and remove the terminal?", or the count when there are several. */
export function removeQuestion(busy: readonly TerminalProgram[], terminals: number): string {
  const what = terminals === 1 ? 'the terminal' : 'the terminals'
  if (busy.length === 1) return `Stop ${busy[0]?.program ?? 'the program'} and remove ${what}?`
  return `Stop ${busy.length} programs and remove ${what}?`
}

export const removeTerminalMachine = setup({
  types: {
    context: {} as Context,
    input: undefined as { calls?: RemoveTerminalCalls } | undefined,
    events: {} as Events,
    emitted: {} as { type: 'remove'; removal: Removal },
  },
  actors: {
    programs: fromPromise<TerminalProgram[], { calls: RemoveTerminalCalls; ids: string[] }>(({ input }) => input.calls.programs(input.ids)),
  },
  actions: {
    // The board archives the nodes; the processes stop in the background (a stop takes its grace).
    remove: emit(({ context }) => ({ type: 'remove' as const, removal: context.removal ?? { nodeIds: [], connectionIds: [] } })),
    stop: ({ context }) => {
      for (const id of context.terminals) void context.calls.stop(id).catch(() => undefined)
    },
    clear: assign({ removal: null, terminals: [], busy: [] }),
  },
}).createMachine({
  id: 'removeTerminal',
  context: ({ input }) => ({ calls: input?.calls ?? CORE, removal: null, terminals: [], busy: [] }),
  initial: 'idle',
  states: {
    idle: {
      on: { REMOVE: { target: 'checking', actions: assign(({ event }) => ({ removal: event.removal, terminals: event.terminals, busy: [] })) } },
    },
    checking: {
      invoke: {
        src: 'programs',
        input: ({ context }) => ({ calls: context.calls, ids: context.terminals }),
        onDone: [
          { guard: ({ event }) => event.output.length > 0, target: 'asking', actions: assign(({ event }) => ({ busy: event.output })) },
          { target: 'idle', actions: ['remove', 'stop', 'clear'] },
        ],
        // The core could not say: a removal is undoable and a stop keeps the last screen, so go on.
        onError: { target: 'idle', actions: ['remove', 'stop', 'clear'] },
      },
    },
    asking: {
      on: {
        CONFIRM: { target: 'idle', actions: ['remove', 'stop', 'clear'] },
        CANCEL: { target: 'idle', actions: 'clear' },
      },
    },
  },
})
