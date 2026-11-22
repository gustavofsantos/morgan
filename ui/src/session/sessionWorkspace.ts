// A session workspace: open or collapsed. The machine owns what must survive a collapse: the run
// stream (one subscription, shared with the orb), the composer with its draft, the selected
// activity tab and which tool lines are open. Collapsing only hides the panel; the run keeps going and the draft stays.
//
//   collapsed ─OPEN→ open ─CLOSE→ collapsed
import { setup, type ActorRefFrom } from 'xstate'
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
}
type Events = { type: 'OPEN' } | { type: 'CLOSE' } | { type: 'TOGGLE' }

export const sessionWorkspaceMachine = setup({
  types: { context: {} as SessionWorkspaceInput, events: {} as Events, input: {} as SessionWorkspaceInput },
  actors: { stream: sessionStreamMachine, composer: composerMachine, activity: activityTabsMachine, tools: toolDisclosureMachine },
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
    // Started after `activity`, so it can reach it: activating a tool line selects that tab.
    { id: 'tools', src: 'tools', input: ({ self }) => ({ activity: self.system.get('activity') as ActorRefFrom<typeof activityTabsMachine> | undefined }) },
  ],
  initial: 'collapsed',
  states: {
    collapsed: { on: { OPEN: 'open', TOGGLE: 'open' } },
    open: { on: { CLOSE: 'collapsed', TOGGLE: 'collapsed' } },
  },
})
