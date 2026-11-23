// A text item being edited in place (#157): the size and alignment its shortcuts set, kept until the
// edit is saved with the words as one batch (one undo step). ProseMirror holds the words themselves.
import { assign, setup } from 'xstate'
import { stepSize, type Align } from './blocks'

type Context = { size: number; align: Align; finished: boolean }

export const textEditMachine = setup({
  types: {
    context: {} as Context,
    input: {} as { size: number; align: Align },
    events: {} as { type: 'STEP_SIZE'; up: boolean } | { type: 'ALIGN'; align: Align } | { type: 'FINISH' },
  },
}).createMachine({
  id: 'textEdit',
  context: ({ input }) => ({ ...input, finished: false }),
  initial: 'editing',
  states: {
    editing: {
      on: {
        STEP_SIZE: { actions: assign(({ context, event }) => ({ size: stepSize(context.size, event.up) })) },
        ALIGN: { actions: assign(({ event }) => ({ align: event.align })) },
        FINISH: { target: 'finished', actions: assign({ finished: true }) },
      },
    },
    finished: { type: 'final' },
  },
})
