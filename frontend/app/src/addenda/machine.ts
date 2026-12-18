import type { Morgan } from '@morgan/client'
import type { Addendum, Event, Note } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, enqueueActions, fromCallback, fromPromise, sendParent, setup } from 'xstate'

import { message } from '../actors'
import { reduce } from './reduce'
import { addedNotice } from './text'
import type { AddendaContext, AddendaEvent, AddendaWrite } from './types'

const EVENTS: AddendaEvent['type'][] = [
  'openStack', 'closeStack', 'collapse', 'startAdd', 'type', 'submit', 'cancel', 'remove', 'copy', 'openLink',
]

/** What a write did: the change for Undo, and a notice. */
interface Done { change: string | null; notice: string | null }

async function run(morgan: Morgan, write: AddendaWrite): Promise<Done> {
  switch (write.op) {
    case 'add': return { change: (await morgan.addAddendum(write.note, write.text)).change.id, notice: null }
    case 'remove': return { change: (await morgan.removeAddendum(write.addendum)).change.id, notice: 'Addendum deleted' }
    case 'copy':
      await morgan.client.copyText(write.text)
      return { change: null, notice: 'Addendum copied' }
    case 'open':
      await morgan.client.openUrl(write.url)
      return { change: null, notice: null }
  }
}

/** The addenda an agent's change added: live, and written by that agent. */
async function added(morgan: Morgan, event: Event): Promise<AddendaEvent | null> {
  const { author } = event.change
  if (author.kind !== 'agent' || event.addenda.length === 0) return null
  const read = await Promise.all(event.addenda.map((id) => morgan.read(`morgan://addendum/${id}`) as Promise<Addendum>))
  const mine = read.filter((addendum) => addendum.archivedAt == null && addendum.author.kind === 'agent' && addendum.author.name === author.name)
  if (mine.length === 0) return null
  const note = await morgan.read(`morgan://note/${mine[0].noteId}`) as Note
  const text = addedNotice(author.name, mine.length, note.text)
  return { type: 'agentAdded', ids: mine.map((addendum) => addendum.id), text, change: event.change.id }
}

/** Hears the agents' addenda as they arrive, for the notice and the orange outline. */
const hear = fromCallback<{ type: 'noop' }, { morgan: Morgan }, AddendaEvent>(({ sendBack, input }) => {
  const tell = async (event: Event) => {
    const next = await added(input.morgan, event)
    if (next != null) sendBack(next)
  }
  return input.morgan.client.subscribe((signal) => {
    if (signal.kind === 'event') tell(signal.event).catch(() => undefined)
  })
})

/** The parent keeps a change for ⌘Z: the whiteboard puts it on its Undo stack. */
export interface Remember { type: 'remember'; change: string }

/** The stacks of addenda under the notes: which one is open, the strip being written, what is new. */
export const addendaMachine = setup({
  types: {
    context: {} as AddendaContext,
    events: {} as AddendaEvent,
    input: {} as { morgan: Morgan },
  },
  actors: { hear, runWrite: fromPromise(({ input }: { input: { morgan: Morgan; write: AddendaWrite } }) => run(input.morgan, input.write)) },
  actions: {
    reduce: assign(({ context, event }) => reduce(context, event)),
    tellAgent: sendParent(({ event }) => {
      const { text, change } = event as Extract<AddendaEvent, { type: 'agentAdded' }>
      return { type: 'toast', text, changes: [change] }
    }),
  },
  guards: { hasWrites: ({ context }) => context.queue.length > 0 },
}).createMachine({
  id: 'addenda',
  type: 'parallel',
  context: ({ input }) => ({ morgan: input.morgan, open: null, writing: null, fresh: [], queue: [] }),
  invoke: { src: 'hear', input: ({ context }) => ({ morgan: context.morgan }) },
  states: {
    stacks: {
      on: { ...Object.fromEntries(EVENTS.map((type) => [type, { actions: 'reduce' }])), agentAdded: { actions: ['reduce', 'tellAgent'] } },
    },
    writes: {
      initial: 'idle',
      states: {
        idle: { always: { guard: 'hasWrites', target: 'writing' } },
        writing: {
          invoke: {
            src: 'runWrite',
            input: ({ context }) => ({ morgan: context.morgan, write: context.queue[0] }),
            onDone: {
              target: 'idle',
              actions: [
                enqueueActions(({ event, enqueue }) => {
                  const { change, notice } = event.output
                  if (change != null) enqueue.sendParent({ type: 'remember', change } satisfies Remember)
                  if (notice != null) enqueue.sendParent({ type: 'toast', text: notice, changes: change == null ? [] : [change] })
                }),
                assign(({ context }) => ({ queue: context.queue.slice(1) })),
              ],
            },
            onError: {
              target: 'idle',
              actions: [
                sendParent(({ event }) => ({ type: 'toast', text: message(event.error) })),
                assign(({ context }) => ({ queue: context.queue.slice(1) })),
              ],
            },
          },
        },
      },
    },
  },
})

export type AddendaActor = ActorRefFrom<typeof addendaMachine>
