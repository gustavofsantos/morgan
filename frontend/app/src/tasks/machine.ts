import type { Morgan, Signal } from '@morgan/client'
import type { BoardContent, ThreadContent } from '@morgan/protocol'
import { assign, enqueueActions, fromCallback, fromPromise, raise, sendParent, setup } from 'xstate'

import { reduce, settled } from './reduce'
import type { TaskboardContext, TaskboardEvent, TaskWrite } from './types'

const EVENTS: TaskboardEvent['type'][] = [
  'content', 'agents', 'thread', 'compose', 'save', 'cancelCompose', 'openTask', 'closeTask', 'cursor', 'step', 'pick', 'closePicker',
  'setStatus', 'setPriority', 'setAssignee', 'sendAssign', 'undoAssign', 'edit', 'remove', 'reply', 'toggleView', 'display', 'group',
  'order', 'filter', 'settings', 'addStatus', 'renameStatus', 'moveStatus', 'removeStatus', 'prefix', 'drag', 'dragOver', 'drop', 'dragEnd',
]

/** How long a task given to an agent waits, with Undo, before it goes to the agent's mailbox. */
export const ASSIGN_DELAY = 8000

/** The writes that say so with Undo. */
const UNDOABLE: Record<string, string> = { archive: 'Task deleted', removeStatus: 'Status deleted' }

export interface TaskboardInput { morgan: Morgan; boardId: string; focus?: string | null }

type Run = { morgan: Morgan; boardId: string; write: TaskWrite }

async function run({ morgan, boardId, write }: Run): Promise<string> {
  switch (write.op) {
    case 'create': return (await morgan.createTask(boardId, { title: write.title, description: write.description, status: write.status, priority: write.priority })).change.id
    case 'update': return (await morgan.updateTask(write.id, write.patch)).change.id
    case 'move': return (await morgan.moveTask(write.id, write.status, write.index)).change.id
    case 'archive': return (await morgan.archive(`morgan://task/${write.id}`)).change.id
    case 'reply': return (await morgan.mail.reply(write.agent, write.thread, write.body)).change.id
    case 'addStatus': return (await morgan.addStatus(boardId, { name: write.name, category: write.category })).change.id
    case 'renameStatus': return (await morgan.renameStatus(boardId, write.status, write.name)).change.id
    case 'moveStatus': return (await morgan.moveStatus(boardId, write.status, write.index)).change.id
    case 'removeStatus': return (await morgan.removeStatus(boardId, write.status, write.to)).change.id
    case 'prefix': return (await morgan.setPrefix(boardId, write.prefix)).change.id
  }
}

/** What the agents write lands in their mailboxes, not on the board, and a run starts or ends there too. */
const mailMoved = (signal: Signal) => signal.kind === 'work' || (signal.kind === 'event' && signal.event.mailboxes.length > 0)

/** The board again, read without counting as opened, and the open task's thread. */
async function reread({ morgan, boardId, thread }: { morgan: Morgan; boardId: string; thread: string | null }) {
  const board = await morgan.read(`morgan://board/${boardId}`) as BoardContent & { kind: 'board' }
  return { board, thread: thread == null ? null : await morgan.mail.openThread(thread).catch((): ThreadContent | null => null) }
}

const threadOf = (context: TaskboardContext) => (context.open == null ? null : context.tasks[context.open]?.threadId ?? null)

export const taskboardMachine = setup({
  types: { context: {} as TaskboardContext, events: {} as TaskboardEvent | { type: 'refresh' }, input: {} as TaskboardInput },
  actors: {
    runWrite: fromPromise(({ input }: { input: Run }) => run(input)),
    reread: fromPromise(({ input }: { input: { morgan: Morgan; boardId: string; thread: string | null } }) => reread(input)),
    agents: fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.mail.listAgents()),
    watch: fromCallback<{ type: 'noop' }, { morgan: Morgan }>(({ sendBack, input }) =>
      input.morgan.client.subscribe((signal) => { if (mailMoved(signal)) sendBack({ type: 'refresh' }) })),
  },
  actions: { reduce: assign(({ context, event }) => (event.type === 'refresh' ? {} : reduce(context, event))) },
  guards: {
    hasWrites: ({ context }) => context.queue.length > 0,
    toAgent: ({ event }) => event.type === 'setAssignee' && event.assignee?.kind === 'agent',
  },
}).createMachine({
  id: 'taskboard',
  type: 'parallel',
  context: ({ input }) => ({
    morgan: input.morgan, boardId: input.boardId, board: null, tasks: {}, agents: [], pending: {}, view: 'board', grouping: 'status',
    ordering: 'manual', cursor: null, open: null, thread: null, composing: null, chained: false, picking: null, assigning: null,
    display: false, settings: false, filter: null, dragging: null, over: null, offset: { x: 0, y: 0 }, queue: [], focus: input.focus ?? null,
  }),
  invoke: [
    { src: 'watch', input: ({ context }) => ({ morgan: context.morgan }) },
    { src: 'agents', input: ({ context }) => ({ morgan: context.morgan }), onDone: { actions: raise(({ event }) => ({ type: 'agents' as const, agents: event.output })) } },
  ],
  states: {
    // Every event is a pure step (reduce.ts).
    tasks: { on: Object.fromEntries(EVENTS.map((type) => [type, { actions: 'reduce' }])) },
    reading: {
      initial: 'idle',
      states: {
        idle: { on: { refresh: 'reading', openTask: 'reading' } },
        reading: {
          on: { refresh: { target: 'reading', reenter: true }, openTask: { target: 'reading', reenter: true } },
          invoke: {
            src: 'reread',
            input: ({ context }) => ({ morgan: context.morgan, boardId: context.boardId, thread: threadOf(context) }),
            onDone: {
              target: 'idle',
              actions: [
                raise(({ event }) => ({ type: 'content' as const, content: event.output.board })),
                raise(({ event }) => ({ type: 'thread' as const, thread: event.output.thread })),
              ],
            },
            onError: 'idle',
          },
        },
      },
    },
    assign: {
      initial: 'idle',
      states: {
        idle: { on: { setAssignee: { guard: 'toAgent', target: 'holding' } } },
        holding: {
          on: { setAssignee: [{ guard: 'toAgent', target: 'holding', reenter: true }, { target: 'idle' }], undoAssign: 'idle', sendAssign: 'idle' },
          after: { [ASSIGN_DELAY]: { target: 'idle', actions: raise({ type: 'sendAssign' }) } },
        },
      },
    },
    writes: {
      initial: 'idle',
      states: {
        idle: { always: { guard: 'hasWrites', target: 'writing' } },
        writing: {
          invoke: {
            src: 'runWrite',
            input: ({ context }) => ({ morgan: context.morgan, boardId: context.boardId, write: context.queue[0] }),
            onDone: {
              target: 'idle',
              actions: [
                enqueueActions(({ context, event, enqueue }) => {
                  const op = context.queue[0]?.op ?? ''
                  const text = UNDOABLE[op]
                  if (text != null) enqueue.sendParent({ type: 'toast', text, changes: [event.output] })
                  if (op === 'reply') enqueue.raise({ type: 'refresh' })
                }),
                assign(({ context }) => settled(context)),
              ],
            },
            onError: {
              target: 'idle',
              actions: [
                sendParent({ type: 'toast', text: 'Could not save the change' }),
                sendParent({ type: 'reloadBoard' }),
                assign(({ context }) => ({ queue: context.queue.slice(1), pending: {} })),
              ],
            },
          },
        },
      },
    },
  },
})
