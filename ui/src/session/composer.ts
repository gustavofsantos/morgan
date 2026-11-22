// The message box of a session workspace. It owns the draft, so collapsing the workspace keeps what
// was typed, and turns Send and Stop into calls to the core. Whether a message starts a run or
// queues behind one is the core's call; the transcript shows the result.
//
//   idle ─SEND (draft not empty)→ sending ─(sent)→ idle
//                                    └─(failed)→ idle, the message back in the draft with the reason
//   idle ─RETRY→ retrying ─(accepted)→ idle
//                    └─(refused)→ idle, with the reason
//
// STOP is a call in any state, not a transition: the stream reports the run ending.
import { assign, fromPromise, setup } from 'xstate'

export type ComposerInput = {
  sessionId: string
  send: (sessionId: string, text: string) => Promise<unknown>
  stop: (sessionId: string) => Promise<unknown>
  /** Runs the stored transcript again, with no new message. */
  retry: (sessionId: string) => Promise<unknown>
}
type Context = ComposerInput & {
  draft: string
  /** The message being sent, kept until the core accepts it. */
  pending: string
  error: string
}
type Events = { type: 'TYPE'; text: string } | { type: 'SEND' } | { type: 'STOP' } | { type: 'RESUME' } | { type: 'RETRY' }

/** What Resume sends: a run needs a message, and this one asks the agent to carry on. */
export const RESUME_TEXT = 'Continue where you left off.'

const reason = (error: unknown) => (error instanceof Error ? error.message : typeof error === 'string' && error !== '' ? error : 'The message was not sent.')

export const composerMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as ComposerInput },
  guards: { hasText: ({ context }) => context.draft.trim() !== '' },
  actors: {
    send: fromPromise<unknown, { run: ComposerInput['send']; sessionId: string; text: string }>(({ input }) => input.run(input.sessionId, input.text)),
    retry: fromPromise<unknown, { run: ComposerInput['retry']; sessionId: string }>(({ input }) => input.run(input.sessionId)),
  },
  actions: {
    stop: ({ context }) => void context.stop(context.sessionId).catch(() => undefined),
  },
}).createMachine({
  id: 'composer',
  context: ({ input }) => ({ ...input, draft: '', pending: '', error: '' }),
  initial: 'idle',
  on: {
    TYPE: { actions: assign({ draft: ({ event }) => event.text, error: '' }) },
    STOP: { actions: 'stop' },
  },
  states: {
    idle: {
      on: {
        // The draft is cleared at once, so a second press cannot send it twice.
        // Starts a new run on the saved history; the saved text is sent as the next message.
        RESUME: { target: 'sending', actions: assign({ pending: RESUME_TEXT, error: '' }) },
        SEND: { guard: 'hasText', target: 'sending', actions: assign({ pending: ({ context }) => context.draft.trim(), draft: '', error: '' }) },
        RETRY: { target: 'retrying', actions: assign({ error: '' }) },
      },
    },
    retrying: {
      invoke: {
        src: 'retry',
        input: ({ context }) => ({ run: context.retry, sessionId: context.sessionId }),
        onDone: 'idle',
        onError: { target: 'idle', actions: assign({ error: ({ event }) => reason(event.error) }) },
      },
    },
    sending: {
      invoke: {
        src: 'send',
        input: ({ context }) => ({ run: context.send, sessionId: context.sessionId, text: context.pending }),
        onDone: { target: 'idle', actions: assign({ pending: '' }) },
        onError: {
          target: 'idle',
          actions: assign(({ context, event }) => ({
            // Keep what was typed meanwhile; otherwise give the failed message back.
            draft: context.draft === '' ? context.pending : context.draft,
            pending: '',
            error: reason(event.error),
          })),
        },
      },
    },
  },
})
