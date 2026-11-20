// Editing one connection label. Commit (Enter or blur) and cancel (Escape) both end
// the session; the machine settles once, so the blur that follows a keypress cannot
// save or close a second time.
import { assign, setup } from 'xstate'

type Context = { initial: string; draft: string }
type Event = { type: 'CHANGE'; value: string } | { type: 'COMMIT' } | { type: 'CANCEL' }

export const labelEditorMachine = setup({
  types: { context: {} as Context, events: {} as Event, input: {} as { label: string } },
  actions: {
    // Provided by the caller: persist the new label / close the editor.
    save: (_context, params: { label: string }) => void params.label,
    close: () => undefined,
  },
  guards: {
    changed: ({ context }) => context.draft.trim() !== context.initial,
  },
}).createMachine({
  id: 'labelEditor',
  context: ({ input }) => ({ initial: input.label, draft: input.label }),
  initial: 'editing',
  states: {
    editing: {
      on: {
        CHANGE: { actions: assign(({ event }) => ({ draft: event.value })) },
        COMMIT: [
          { guard: 'changed', target: 'done', actions: [{ type: 'save', params: ({ context }) => ({ label: context.draft.trim() }) }, 'close'] },
          { target: 'done', actions: 'close' },
        ],
        CANCEL: { target: 'done', actions: 'close' },
      },
    },
    done: { type: 'final' },
  },
})
