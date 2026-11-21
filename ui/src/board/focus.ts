import { assign, setup } from 'xstate'
import type { ThreadDraft } from './threads'

type Events = { type: 'OPEN'; id: string; comment?: ThreadDraft } | { type: 'CLOSE' } | { type: 'FULLSCREEN' } | { type: 'ESCAPE' }

export const focusMachine = setup({
  types: { context: {} as { id: string | null; fullscreen: boolean; comment: ThreadDraft | null }, events: {} as Events },
}).createMachine({
  context: { id: null, fullscreen: false, comment: null },
  on: {
    OPEN: { actions: assign(({ event }) => ({ id: event.id, fullscreen: false, comment: event.comment ?? null })) },
    CLOSE: { actions: assign({ id: null, fullscreen: false, comment: null }) },
    FULLSCREEN: { actions: assign(({ context }) => ({ fullscreen: !context.fullscreen })) },
    ESCAPE: [
      { guard: ({ context }) => context.fullscreen, actions: assign({ fullscreen: false }) },
      { actions: assign({ id: null }) },
    ],
  },
})
