// The tag data a view needs: the flat tag list (for autocomplete and merge) and each item's tags,
// plus how many boards each doc or post-it sits on (the node footer shows it).
// A machine watches the store's change sequence and reloads both when it moves, so writes from
// MCP, another board or a tag rename show up without a manual refresh. The read is injected, so
// the machine runs without the core in tests.
import { assign, fromCallback, setup } from 'xstate'
import type { ItemTag, TagRef } from './core'

export type TagIndexSnapshot = {
  /** Every active tag, flat, parents before children. */
  tags: TagRef[]
  /** The active tags of each item (board, doc or post-it), by target id. */
  tagsByTarget: Record<string, TagRef[]>
  /** How many boards each placed doc or post-it sits on, by content id. Unplaced content is absent. */
  boardCounts: Record<string, number>
}

/** The number of distinct boards a doc or post-it sits on (the core's `board_counts`). */
export type BoardCount = { content_id: string; boards: number }

/** What one read returns: the sequence it was taken at, and the data. `null` when nothing moved. */
export type TagIndexRead = { seq: number; tags: TagRef[]; items: ItemTag[]; counts?: BoardCount[] } | null

export type TagIndexInput = {
  /** Reads the index if the store moved past `sinceSeq`; `null` when it did not. */
  read: (sinceSeq: number | null) => Promise<TagIndexRead>
  intervalMs?: number
}

type Context = TagIndexSnapshot & {
  seq: number | null
  error: string | null
  read: TagIndexInput['read']
  intervalMs: number
  /** The data the snapshot was built from. A reload with the same data keeps the old objects. */
  key: string
}

type Event = { type: 'LOADED'; seq: number; tags: TagRef[]; items: ItemTag[]; counts: BoardCount[] } | { type: 'FAILED'; message: string }

export const DEFAULT_TAG_INDEX_INTERVAL_MS = 500

function dataKey(tags: readonly TagRef[], items: readonly ItemTag[], counts: readonly BoardCount[]): string {
  return JSON.stringify([tags, items, counts])
}

export function countsByContent(counts: readonly BoardCount[]): Record<string, number> {
  return Object.fromEntries(counts.map((count) => [count.content_id, count.boards]))
}

export function groupByTarget(items: readonly ItemTag[]): Record<string, TagRef[]> {
  const grouped: Record<string, TagRef[]> = {}
  for (const item of items) {
    const tag = { id: item.id, path: item.path }
    const list = grouped[item.target_id] ?? []
    list.push(tag)
    grouped[item.target_id] = list
  }
  return grouped
}

export const tagIndexMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Event,
    input: {} as TagIndexInput,
  },
  actors: {
    watch: fromCallback<Event, { read: TagIndexInput['read']; intervalMs: number; since: number | null }>(
      ({ input, sendBack }) => {
        let since = input.since
        let busy = false
        let stopped = false
        const poll = async () => {
          if (busy) return
          busy = true
          try {
            const read = await input.read(since)
            if (stopped || read === null) return
            since = read.seq
            sendBack({ type: 'LOADED', seq: read.seq, tags: read.tags, items: read.items, counts: read.counts ?? [] })
          } catch (error) {
            if (!stopped) sendBack({ type: 'FAILED', message: error instanceof Error ? error.message : String(error) })
          } finally {
            busy = false
          }
        }
        const timer = window.setInterval(() => void poll(), input.intervalMs)
        return () => {
          stopped = true
          window.clearInterval(timer)
        }
      },
    ),
  },
}).createMachine({
  id: 'tagIndex',
  context: ({ input }) => ({
    tags: [],
    tagsByTarget: {},
    boardCounts: {},
    seq: null,
    error: null,
    read: input.read,
    intervalMs: input.intervalMs ?? DEFAULT_TAG_INDEX_INTERVAL_MS,
    key: '',
  }),
  invoke: {
    src: 'watch',
    input: ({ context }) => ({ read: context.read, intervalMs: context.intervalMs, since: context.seq }),
  },
  on: {
    LOADED: [
      {
        // Another write moved the sequence but not the tags: keep the same objects, so memoized
        // node chips do not re-render.
        guard: ({ context, event }) => context.key === dataKey(event.tags, event.items, event.counts),
        actions: assign({ seq: ({ event }) => event.seq, error: null }),
      },
      {
        actions: assign({
          seq: ({ event }) => event.seq,
          tags: ({ event }) => event.tags,
          tagsByTarget: ({ event }) => groupByTarget(event.items),
          boardCounts: ({ event }) => countsByContent(event.counts),
          key: ({ event }) => dataKey(event.tags, event.items, event.counts),
          error: null,
        }),
      },
    ],
    FAILED: {
      actions: assign({ error: ({ event }) => event.message }),
    },
  },
})
