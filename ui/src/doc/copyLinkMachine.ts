// The focus panel's Copy link button (#191): copies, then says "Copied" (or "Couldn't copy") for a
// moment before it goes back to its icon. The button is keyed by document, so a new doc starts idle.
import { fromPromise, setup } from 'xstate'
import { copyDocLink } from './docLink'

/** How long the button confirms a copy (or a failure). */
export const COPIED_MS = 1600

export const copyLinkMachine = setup({
  types: {
    context: {} as { docId: string },
    input: {} as { docId: string },
    events: {} as { type: 'COPY' },
  },
  actors: { copy: fromPromise(({ input }: { input: { docId: string } }) => copyDocLink(input.docId)) },
  delays: { confirm: COPIED_MS },
}).createMachine({
  id: 'copyLink',
  context: ({ input }) => ({ docId: input.docId }),
  initial: 'idle',
  states: {
    idle: { on: { COPY: 'copying' } },
    copying: {
      invoke: { src: 'copy', input: ({ context }) => ({ docId: context.docId }), onDone: 'copied', onError: 'failed' },
    },
    copied: { after: { confirm: 'idle' }, on: { COPY: 'copying' } },
    failed: { after: { confirm: 'idle' }, on: { COPY: 'copying' } },
  },
})
