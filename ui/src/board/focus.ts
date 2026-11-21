import { assign, setup } from 'xstate'
import type { ThreadDraft } from './threads'

type Events = { type: 'OPEN'; id: string; animate?: boolean; comment?: ThreadDraft } | { type: 'CLOSE' } | { type: 'FULLSCREEN' } | { type: 'ESCAPE' }

const closed = { id: null as string | null, fullscreen: false, animate: false, comment: null as ThreadDraft | null }

export const focusMachine = setup({
  types: { context: {} as typeof closed, events: {} as Events },
}).createMachine({
  context: closed,
  on: {
    OPEN: { actions: assign(({ event }) => ({ id: event.id, fullscreen: false, animate: event.animate ?? false, comment: event.comment ?? null })) },
    CLOSE: { actions: assign(closed) },
    FULLSCREEN: { actions: assign(({ context }) => ({ fullscreen: !context.fullscreen })) },
    ESCAPE: [
      { guard: ({ context }) => context.fullscreen, actions: assign({ fullscreen: false }) },
      { actions: assign(closed) },
    ],
  },
})
