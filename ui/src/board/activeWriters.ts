// Which nodes an agent is writing to right now. The core marks a block, node or connection for a few
// seconds after each agent write; a machine polls that list while the board is open and hands each
// node the name of the writer behind it. The read is injected, so the machine runs without the core.
import { assign, fromCallback, setup } from 'xstate'
import type { ActiveWriter } from '../session/changesCore'

export type ActiveWritersInput = {
  read: () => Promise<ActiveWriter[]>
  intervalMs?: number
}

type Context = { writers: ActiveWriter[]; input: ActiveWritersInput }
type Event = { type: 'LOADED'; writers: ActiveWriter[] }

export const DEFAULT_WRITERS_INTERVAL_MS = 1000

const same = (a: readonly ActiveWriter[], b: readonly ActiveWriter[]) => JSON.stringify(a) === JSON.stringify(b)

export const activeWritersMachine = setup({
  types: { context: {} as Context, events: {} as Event, input: {} as ActiveWritersInput },
  actors: {
    watch: fromCallback<Event, ActiveWritersInput>(({ input, sendBack }) => {
      let busy = false
      let stopped = false
      const poll = async () => {
        if (busy) return
        busy = true
        try {
          const writers = await input.read()
          // A core that answers nothing (or something else) marks nothing.
          if (!stopped) sendBack({ type: 'LOADED', writers: Array.isArray(writers) ? writers : [] })
        } catch {
          // The next tick tries again; a missed read leaves the marks as they were.
        } finally {
          busy = false
        }
      }
      void poll()
      const timer = window.setInterval(() => void poll(), input.intervalMs ?? DEFAULT_WRITERS_INTERVAL_MS)
      return () => {
        stopped = true
        window.clearInterval(timer)
      }
    }),
  },
}).createMachine({
  id: 'activeWriters',
  context: ({ input }) => ({ writers: [], input }),
  invoke: { src: 'watch', input: ({ context }) => context.input },
  on: {
    // The same list keeps the same array, so nodes do not re-render on every poll.
    LOADED: { actions: assign({ writers: ({ context, event }) => (same(context.writers, event.writers) ? context.writers : event.writers) }) },
  },
})

/** The writer behind a node: one writing to its content, or to the node itself on this board. */
export function writerFor(writers: readonly ActiveWriter[], node: { id: string; contentId: string }, boardId: string): string | undefined {
  const found = writers.find((writer) => writer.doc_id === node.contentId || (writer.doc_id === boardId && writer.target_id === node.id))
  return found?.writer_name || (found ? 'An agent' : undefined)
}
