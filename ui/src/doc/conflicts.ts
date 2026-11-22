// The conflict card's data and actions. A person and an agent changed the same block within 40 s of
// each other: the core finds such blocks, and this machine shows them without ever blocking an edit
// (the person keeps typing in the editor under the card). The reader can compare the versions, keep
// both as whole blocks, ask the agent to merge them, or dismiss the card.
//
//   idle ─KEEP_BOTH | ASK | DISMISS→ working ─done→ idle (the card goes) ─error→ idle (the card stays, says why)
//   COMPARE id → opens or closes the versions under a card (any state)
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { BlockConflict } from '../session/changesCore'

export type ConflictApi = {
  read: (docId: string) => Promise<BlockConflict[]>
  keepBoth: (docId: string, conflictId: string) => Promise<unknown>
  dismiss: (docId: string, conflictId: string) => Promise<unknown>
  /** Sends the agent's session a message; the way to "Ask to merge". */
  send: (sessionId: string, text: string) => Promise<unknown>
}
export type ConflictsInput = { docId: string; api: ConflictApi; intervalMs?: number }
type Action = { kind: 'keep_both' | 'ask' | 'dismiss'; conflict: BlockConflict }
type Context = ConflictsInput & { conflicts: BlockConflict[]; comparing: string | null; busy: string | null; error: string | null }
type Events =
  | { type: 'LOADED'; conflicts: BlockConflict[] }
  | { type: 'COMPARE'; id: string }
  | { type: 'KEEP_BOTH'; id: string }
  | { type: 'ASK'; id: string }
  | { type: 'DISMISS'; id: string }

export const DEFAULT_CONFLICT_INTERVAL_MS = 2000
/** The most of a block's text that goes into a message to the agent. */
export const MESSAGE_TEXT_CHARS = 400

const cut = (text: string) => (text.length > MESSAGE_TEXT_CHARS ? `${text.slice(0, MESSAGE_TEXT_CHARS - 1).trimEnd()}…` : text)

/** What "Ask to merge" says to the agent: where the clash is, both versions, and what to do. */
export function mergeRequest(conflict: BlockConflict): string {
  return [
    `You and a person both changed one block of the document ${conflict.doc_id} within 40 seconds (block ${conflict.block_id}).`,
    `Your version: ${JSON.stringify(cut(conflict.agent))}`,
    `Their version: ${JSON.stringify(cut(conflict.person))}`,
    'Read the document again with doc.read, then merge the two into one block that keeps what each of you meant, using doc.patch with the heads you read.',
  ].join('\n')
}

/** One line of a block's text for a heading: whitespace collapsed, cut. */
export function excerpt(text: string, max = 60): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

export const conflictsMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as ConflictsInput },
  actors: {
    watch: fromCallback<Events, ConflictsInput>(({ input, sendBack }) => {
      let busy = false
      let stopped = false
      const poll = async () => {
        if (busy) return
        busy = true
        try {
          const conflicts = await input.api.read(input.docId)
          if (!stopped) sendBack({ type: 'LOADED', conflicts: Array.isArray(conflicts) ? conflicts : [] })
        } catch {
          // Try again on the next tick; the cards stay as they are.
        } finally {
          busy = false
        }
      }
      void poll()
      const timer = window.setInterval(() => void poll(), input.intervalMs ?? DEFAULT_CONFLICT_INTERVAL_MS)
      return () => {
        stopped = true
        window.clearInterval(timer)
      }
    }),
    act: fromPromise<void, { input: ConflictsInput; action: Action }>(async ({ input: { input, action } }) => {
      const { api, docId } = input
      const { conflict } = action
      if (action.kind === 'keep_both') await api.keepBoth(docId, conflict.id)
      else if (action.kind === 'dismiss') await api.dismiss(docId, conflict.id)
      else {
        if (!conflict.session_id) throw new Error('This agent has no session to ask.')
        await api.send(conflict.session_id, mergeRequest(conflict))
        await api.dismiss(docId, conflict.id)
      }
    }),
  },
}).createMachine({
  id: 'conflicts',
  context: ({ input }) => ({ ...input, conflicts: [], comparing: null, busy: null, error: null }),
  invoke: { src: 'watch', input: ({ context }) => context },
  initial: 'idle',
  on: {
    LOADED: { actions: assign({ conflicts: ({ context, event }) => (JSON.stringify(context.conflicts) === JSON.stringify(event.conflicts) ? context.conflicts : event.conflicts) }) },
    COMPARE: { actions: assign({ comparing: ({ context, event }) => (context.comparing === event.id ? null : event.id) }) },
  },
  states: {
    idle: {
      on: {
        KEEP_BOTH: { guard: ({ context, event }) => context.conflicts.some((c) => c.id === event.id), target: 'working', actions: assign({ busy: ({ event }) => event.id, error: null }) },
        ASK: { guard: ({ context, event }) => context.conflicts.some((c) => c.id === event.id), target: 'working', actions: assign({ busy: ({ event }) => event.id, error: null }) },
        DISMISS: { guard: ({ context, event }) => context.conflicts.some((c) => c.id === event.id), target: 'working', actions: assign({ busy: ({ event }) => event.id, error: null }) },
      },
    },
    working: {
      invoke: {
        src: 'act',
        input: ({ context, event }) => ({
          input: context,
          action: {
            kind: event.type === 'KEEP_BOTH' ? 'keep_both' : event.type === 'ASK' ? 'ask' : 'dismiss',
            conflict: context.conflicts.find((c) => c.id === context.busy),
          } as Action,
        }),
        onDone: {
          target: 'idle',
          actions: assign({
            conflicts: ({ context }) => context.conflicts.filter((c) => c.id !== context.busy),
            comparing: ({ context }) => (context.comparing === context.busy ? null : context.comparing),
            busy: null,
          }),
        },
        onError: { target: 'idle', actions: assign({ busy: null, error: ({ event }) => (event.error instanceof Error ? event.error.message : 'That did not work. Try again.') }) },
      },
    },
  },
})
