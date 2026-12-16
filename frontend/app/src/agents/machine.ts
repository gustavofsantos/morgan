import type { Morgan, MorganClient } from '@morgan/client'
import type { Event, Work } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, enqueueActions, fromCallback, fromPromise, setup } from 'xstate'

import type { Tracking } from './works'
import { ended, reconcile, started, summary, wrote } from './works'

type Heard = { type: 'work'; work: Work } | { type: 'wrote'; event: Event } | { type: 'reconnected' }

const hear = fromCallback<{ type: 'noop' }, { client: MorganClient }, Heard>(({ sendBack, input }) =>
  input.client.subscribe((signal) => {
    if (signal.kind === 'work') sendBack({ type: 'work', work: signal.work })
    else if (signal.kind === 'event') sendBack({ type: 'wrote', event: signal.event })
    else sendBack({ type: 'reconnected' })
  }))

const listWorks = fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.listWorks())

/** What the app asks of its parent when a work ends: the banner with its Undo. */
export interface WorkDone { type: 'toast'; text: string; changes: string[]; revert: true }

/** Follows the agents' works: what they are writing now, and the banner when one ends. */
export const agentsMachine = setup({
  types: {
    context: {} as { morgan: Morgan; tracking: Tracking },
    events: {} as Heard,
    input: {} as { morgan: Morgan },
  },
  actors: { hear, listWorks },
  actions: {
    finish: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'work') return
      const tracked = context.tracking[event.work.id]
      const text = tracked == null ? null : summary(tracked)
      if (tracked != null && text != null) enqueue.sendParent({ type: 'toast', text, changes: tracked.changes, revert: true } satisfies WorkDone)
      enqueue.assign({ tracking: ended(context.tracking, event.work.id) })
    }),
  },
}).createMachine({
  id: 'agents',
  context: ({ input }) => ({ morgan: input.morgan, tracking: {} }),
  invoke: { src: 'hear', input: ({ context }) => ({ client: context.morgan.client }) },
  on: {
    work: [
      { guard: ({ event }) => event.work.endedAt != null, actions: 'finish' },
      { actions: assign({ tracking: ({ context, event }) => started(context.tracking, event.work) }) },
    ],
    wrote: { actions: assign({ tracking: ({ context, event }) => wrote(context.tracking, event.event) }) },
  },
  initial: 'loading',
  states: {
    loading: {
      on: { reconnected: { target: 'loading', reenter: true } },
      invoke: {
        src: 'listWorks',
        input: ({ context }) => ({ morgan: context.morgan }),
        onDone: { target: 'ready', actions: assign({ tracking: ({ context, event }) => reconcile(context.tracking, event.output) }) },
        onError: 'ready',
      },
    },
    ready: { on: { reconnected: 'loading' } },
  },
})

export type AgentsActor = ActorRefFrom<typeof agentsMachine>
