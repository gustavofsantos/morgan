import type { Morgan } from '@morgan/client'
import { assign, enqueueActions, fromPromise, sendParent, setup } from 'xstate'

import { reduce, settled } from './reduce'
import type { CardWrite, TaskboardContext, TaskboardEvent } from './types'

const EVENTS: TaskboardEvent['type'][] = [
  'content', 'compose', 'save', 'composeColor', 'cancelCompose', 'openCard', 'closeCard', 'color', 'moveTo', 'remove',
  'nameColumn', 'rename', 'cancelName', 'toggleLater', 'drag', 'dragOver', 'drop', 'dragEnd',
]

export interface TaskboardInput { morgan: Morgan; boardId: string; focus?: string | null }

async function run(input: { morgan: Morgan; boardId: string; write: CardWrite }): Promise<string> {
  const { morgan, boardId, write } = input
  switch (write.op) {
    case 'create': return (await morgan.createNote(boardId, { text: write.text, x: 0, y: 0, column: write.column, color: write.color })).change.id
    case 'update': return (await morgan.updateNote(write.id, write.patch)).change.id
    case 'move': return (await morgan.moveNote(write.id, write.column, write.index)).change.id
    case 'archive': return (await morgan.archive(`morgan://note/${write.id}`)).change.id
    case 'rename': return (await morgan.updateColumn(boardId, write.column, { name: write.name })).change.id
  }
}

export const taskboardMachine = setup({
  types: {
    context: {} as TaskboardContext,
    events: {} as TaskboardEvent,
    input: {} as TaskboardInput,
  },
  actors: { runWrite: fromPromise(({ input }: { input: { morgan: Morgan; boardId: string; write: CardWrite } }) => run(input)) },
  actions: { reduce: assign(({ context, event }) => reduce(context, event)) },
  guards: { hasWrites: ({ context }) => context.queue.length > 0 },
}).createMachine({
  id: 'taskboard',
  type: 'parallel',
  context: ({ input }) => ({
    morgan: input.morgan,
    boardId: input.boardId,
    board: null,
    notes: {},
    pending: {},
    composing: null,
    draftColor: 'yellow',
    chained: false,
    open: null,
    naming: null,
    unfolded: false,
    dragging: null,
    over: null,
    offset: { x: 0, y: 0 },
    queue: [],
    focus: input.focus ?? null,
  }),
  states: {
    // Every event is a pure step (reduce.ts).
    cards: { on: Object.fromEntries(EVENTS.map((type) => [type, { actions: 'reduce' }])) },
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
                  if (context.queue[0]?.op === 'archive') {
                    enqueue.sendParent({ type: 'toast', text: 'Cartão removido', changes: [event.output] })
                  }
                }),
                assign(({ context }) => settled(context)),
              ],
            },
            onError: {
              target: 'idle',
              actions: [
                sendParent({ type: 'toast', text: 'Não consegui salvar a mudança' }),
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
