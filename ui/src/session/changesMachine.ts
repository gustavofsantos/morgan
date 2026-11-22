// The Changes tab's data: the turns of a session that edited something, and what the selected turn
// changed. It reads while the workspace is open (WATCH) and stops when it collapses (UNWATCH). A
// read that fails keeps what is showing and tries again, so a hiccup never blanks the tab.
// The reads are injected, so the machine runs without the core in tests.
//
//   idle ─WATCH→ loading ─→ waiting ─(interval)→ loading
//                   └─ error → failed ─(interval)→ loading
//   SELECT turn → loading (any watching state);  UNWATCH → idle
//   REVERT → reverting → loading: undoes the shown turn; `reverted` holds what it did until the next
//   SELECT or REVERT. A revert that fails sets `revertFailed` and nothing else changes.
import { assign, fromPromise, setup } from 'xstate'
import type { TurnChanges, TurnRevert, TurnSummary } from './changesCore'

export type ChangesInput = {
  sessionId: string
  readTurns: (sessionId: string) => Promise<TurnSummary[]>
  readChanges: (sessionId: string, turn: number) => Promise<TurnChanges>
  revert: (sessionId: string, turn: number) => Promise<TurnRevert>
  intervalMs?: number
}

type Loaded = { turns: TurnSummary[]; changes: TurnChanges | null }
type Context = ChangesInput & {
  turns: TurnSummary[]
  /** The turn the reader picked; null follows the newest. */
  selected: number | null
  changes: TurnChanges | null
  failed: boolean
  /** The result of the last revert, until the reader moves on. */
  reverted: TurnRevert | null
  revertFailed: boolean
}
type Events = { type: 'WATCH' } | { type: 'UNWATCH' } | { type: 'SELECT'; turn: number | null } | { type: 'REVERT' }

export const DEFAULT_CHANGES_INTERVAL_MS = 1500

/** The turn being shown: the reader's pick if it still exists, else the newest. */
export const shownTurn = (turns: readonly TurnSummary[], selected: number | null): number | null =>
  selected !== null && turns.some((turn) => turn.turn === selected) ? selected : (turns[0]?.turn ?? null)

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const changesMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as ChangesInput },
  actors: {
    load: fromPromise<Loaded, { input: ChangesInput; selected: number | null }>(async ({ input: { input, selected } }) => {
      const turns = await input.readTurns(input.sessionId)
      const turn = shownTurn(turns, selected)
      return { turns, changes: turn === null ? null : await input.readChanges(input.sessionId, turn) }
    }),
    revert: fromPromise<TurnRevert, { input: ChangesInput; turn: number }>(({ input: { input, turn } }) => input.revert(input.sessionId, turn)),
  },
  delays: { interval: ({ context }) => context.intervalMs ?? DEFAULT_CHANGES_INTERVAL_MS },
}).createMachine({
  id: 'changes',
  context: ({ input }) => ({ ...input, turns: [], selected: null, changes: null, failed: false, reverted: null, revertFailed: false }),
  initial: 'idle',
  on: { UNWATCH: '.idle' },
  states: {
    idle: { on: { WATCH: 'loading', SELECT: { actions: assign({ selected: ({ event }) => event.turn, reverted: null, revertFailed: false }) } } },
    loading: {
      on: { SELECT: { target: 'loading', reenter: true, actions: assign({ selected: ({ event }) => event.turn, reverted: null, revertFailed: false }) } },
      invoke: {
        src: 'load',
        input: ({ context }) => ({ input: context, selected: context.selected }),
        onDone: {
          target: 'waiting',
          actions: assign(({ context, event }) => ({
            failed: false,
            turns: same(context.turns, event.output.turns) ? context.turns : event.output.turns,
            changes: same(context.changes, event.output.changes) ? context.changes : event.output.changes,
          })),
        },
        onError: { target: 'waiting', actions: assign({ failed: true }) },
      },
    },
    waiting: {
      after: { interval: 'loading' },
      on: {
        SELECT: { target: 'loading', actions: assign({ selected: ({ event }) => event.turn, reverted: null, revertFailed: false }) },
        REVERT: { target: 'reverting', guard: ({ context }) => shownTurn(context.turns, context.selected) !== null },
      },
    },
    reverting: {
      invoke: {
        src: 'revert',
        input: ({ context }) => ({ input: context, turn: shownTurn(context.turns, context.selected) ?? 0 }),
        onDone: { target: 'loading', actions: assign({ reverted: ({ event }) => event.output, revertFailed: false }) },
        onError: { target: 'waiting', actions: assign({ reverted: null, revertFailed: true }) },
      },
    },
  },
})
