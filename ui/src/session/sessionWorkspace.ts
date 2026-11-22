// A session workspace: open or collapsed. The machine owns what must survive a collapse: the run
// stream (one subscription, shared with the orb), the composer with its draft, the selected
// activity tab and which tool lines are open. Collapsing only hides the panel; the run keeps going and the draft stays.
//
//   collapsed ─OPEN→ open ─CLOSE→ collapsed
// The Changes tab reads (`changes` child) only while open.
import { sendTo, setup, type ActorRefFrom } from 'xstate'
import { revertTurn, sessionTurns, turnChanges } from './changesCore'
import { changesMachine, type ChangesInput } from './changesMachine'
import { activityTabsMachine } from './activityTabs'
import { composerMachine } from './composer'
import { retrySession, sendSessionMessage, stopSession, type SessionSubscribe } from './sessionCore'
import { sessionStreamMachine, type FrameScheduler } from './sessionStream'
import { toolDisclosureMachine } from './toolDisclosure'

export type SessionWorkspaceInput = {
  sessionId: string
  subscribe: SessionSubscribe
  report?: (name: string, fields: Record<string, number>) => void
  scheduler?: FrameScheduler
  send?: (sessionId: string, text: string) => Promise<unknown>
  stop?: (sessionId: string) => Promise<unknown>
  retry?: (sessionId: string) => Promise<unknown>
  /** How the Changes tab reads; the core's by default. */
  changes?: Pick<ChangesInput, 'readTurns' | 'readChanges' | 'intervalMs'>
}
type Events = { type: 'OPEN' } | { type: 'CLOSE' } | { type: 'TOGGLE' }

export const sessionWorkspaceMachine = setup({
  types: { context: {} as SessionWorkspaceInput, events: {} as Events, input: {} as SessionWorkspaceInput },
  actors: { stream: sessionStreamMachine, composer: composerMachine, activity: activityTabsMachine, tools: toolDisclosureMachine, changes: changesMachine },
}).createMachine({
  id: 'sessionWorkspace',
  context: ({ input }) => input,
  invoke: [
    {
      id: 'stream',
      src: 'stream',
      input: ({ context }) => ({
        sessionId: context.sessionId,
        subscribe: context.subscribe,
        ...(context.report ? { report: context.report } : {}),
        ...(context.scheduler ? { scheduler: context.scheduler } : {}),
      }),
    },
    {
      id: 'composer',
      src: 'composer',
      input: ({ context }) => ({
        sessionId: context.sessionId,
        send: context.send ?? sendSessionMessage,
        stop: context.stop ?? stopSession,
        retry: context.retry ?? retrySession,
      }),
    },
    { id: 'activity', systemId: 'activity', src: 'activity' },
    // Reads only while the workspace is open (see `open` below).
    {
      id: 'changes',
      src: 'changes',
      input: ({ context }) => ({ sessionId: context.sessionId, readTurns: sessionTurns, readChanges: turnChanges, revert: revertTurn, ...context.changes }),
    },
    // Started after `activity`, so it can reach it: activating a tool line selects that tab.
    { id: 'tools', src: 'tools', input: ({ self }) => ({ activity: self.system.get('activity') as ActorRefFrom<typeof activityTabsMachine> | undefined }) },
  ],
  initial: 'collapsed',
  states: {
    collapsed: { on: { OPEN: 'open', TOGGLE: 'open' } },
    open: {
      entry: sendTo('changes', { type: 'WATCH' }),
      exit: sendTo('changes', { type: 'UNWATCH' }),
      on: { CLOSE: 'collapsed', TOGGLE: 'collapsed' },
    },
  },
})
