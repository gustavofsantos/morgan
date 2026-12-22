import type { Morgan } from '@morgan/client'
import type { Item, NoteColor } from '@morgan/protocol'
import { assign, enqueueActions, fromCallback, fromPromise, sendParent, setup } from 'xstate'
import type { ActorRefFrom } from 'xstate'

import type { Failure, Picture } from './rules'
import { DRAWN_MAX, drawKey, MERMAID_MAX, mermaidFailure, tooLong } from './rules'
import { drawMermaid, loadKatex } from './loaders'
import type { RenderMath } from './loaders'
import { plainTitle } from './plain'

/** A diagram drawn, or why it was not. */
export type Drawn = { picture: Picture } | { failure: Failure }

interface Job { key: string; source: string; color: NoteColor }

export interface MarkdownContext {
  morgan: Morgan
  /** KaTeX's renderer, once loaded. */
  math: RenderMath | null
  mathFailed: boolean
  /** Diagrams waiting to be drawn, one at a time. */
  queue: Job[]
  /** Drawn diagrams by {@link drawKey}, the oldest first. */
  drawn: Record<string, Drawn>
  /** The titles of the items morgan:// links point at; null when the item is gone. */
  titles: Record<string, string | null>
}

export type MarkdownEvent =
  | { type: 'needMath' }
  | { type: 'draw'; source: string; color: NoteColor }
  | { type: 'title'; uri: string }
  | { type: 'titled'; uri: string; title: string | null }
  | { type: 'follow'; url: string }
  | { type: 'go'; board: string; note: string | null }

/** Keeps the newest {@link DRAWN_MAX} drawings. */
function keep(drawn: Record<string, Drawn>, key: string, value: Drawn): Record<string, Drawn> {
  const { [key]: _old, ...rest } = drawn
  const entries = Object.entries({ ...rest, [key]: value })
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - DRAWN_MAX)))
}

/** The title of what an address points at: a note's first line, a board's title. */
function titleOf(item: Item): string {
  if (item.kind === 'board') return item.board.title
  if (item.kind === 'task') return `${item.key} ${item.title}`
  if (item.kind === 'thread') return item.thread.subject
  if (item.kind === 'agent' || item.kind === 'project') return item.name
  if (item.kind === 'diagram') return item.title
  return plainTitle('text' in item ? item.text : '')
}

const readTitle = fromCallback<{ type: 'noop' }, { morgan: Morgan; uri: string }, MarkdownEvent>(({ input, sendBack }) => {
  input.morgan.read(input.uri)
    .then((item) => sendBack({ type: 'titled', uri: input.uri, title: titleOf(item) }))
    .catch(() => sendBack({ type: 'titled', uri: input.uri, title: null }))
})

/** Opens a link: http(s) in the browser, a morgan:// address in the app. */
const follow = fromCallback<{ type: 'noop' }, { morgan: Morgan; url: string }, MarkdownEvent>(({ input, sendBack }) => {
  const { morgan, url } = input
  if (/^https?:\/\//.test(url)) {
    morgan.client.openUrl(url).catch(() => undefined)
    return
  }
  morgan.read(url)
    .then((item) => {
      if (item.kind === 'board') sendBack({ type: 'go', board: item.board.id, note: null })
      else if ('boardId' in item) sendBack({ type: 'go', board: item.boardId, note: item.kind === 'note' ? item.id : null })
    })
    .catch(() => undefined)
})

export const markdownMachine = setup({
  types: { context: {} as MarkdownContext, events: {} as MarkdownEvent, input: {} as { morgan: Morgan } },
  actors: {
    loadMath: fromPromise(() => loadKatex()),
    draw: fromPromise(({ input }: { input: Job }) => drawMermaid(input)),
    readTitle,
    follow,
  },
  actions: {
    enqueue: assign(({ context, event }) => {
      if (event.type !== 'draw') return {}
      const key = drawKey(event.source, event.color)
      if (context.drawn[key] != null || context.queue.some((job) => job.key === key)) return {}
      if (event.source.length > MERMAID_MAX) return { drawn: keep(context.drawn, key, { failure: tooLong(event.source) }) }
      return { queue: [...context.queue, { key, source: event.source, color: event.color }] }
    }),
    askTitle: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'title' || event.uri in context.titles) return
      enqueue.assign({ titles: { ...context.titles, [event.uri]: null } })
      enqueue.spawnChild('readTitle', { input: { morgan: context.morgan, uri: event.uri } })
    }),
  },
  guards: { waiting: ({ context }) => context.queue.length > 0 },
}).createMachine({
  id: 'markdown',
  type: 'parallel',
  context: ({ input }) => ({ morgan: input.morgan, math: null, mathFailed: false, queue: [], drawn: {}, titles: {} }),
  on: {
    draw: { actions: 'enqueue' },
    title: { actions: 'askTitle' },
    titled: { actions: assign(({ context, event }) => ({ titles: { ...context.titles, [event.uri]: event.title } })) },
    follow: { actions: enqueueActions(({ context, event, enqueue }) => enqueue.spawnChild('follow', { input: { morgan: context.morgan, url: event.url } })) },
    go: { actions: sendParent(({ event }) => ({ type: 'open', id: event.board, note: event.note ?? undefined })) },
  },
  states: {
    math: {
      initial: 'idle',
      states: {
        idle: { on: { needMath: 'loading' } },
        loading: {
          invoke: {
            src: 'loadMath',
            onDone: { target: 'ready', actions: assign(({ event }) => ({ math: event.output })) },
            onError: { target: 'failed', actions: assign({ mathFailed: true }) },
          },
        },
        ready: {},
        failed: {},
      },
    },
    drawing: {
      initial: 'idle',
      states: {
        idle: { always: { guard: 'waiting', target: 'working' } },
        working: {
          invoke: {
            src: 'draw',
            input: ({ context }) => context.queue[0],
            onDone: { target: 'idle', actions: assign(({ context, event }) => done(context, { picture: event.output })) },
            onError: { target: 'idle', actions: assign(({ context, event }) => done(context, { failure: mermaidFailure(event.error, context.queue[0].source) })) },
          },
        },
      },
    },
  },
})

/** The first job is drawn: it leaves the queue and joins the drawings. */
function done(context: MarkdownContext, value: Drawn): Partial<MarkdownContext> {
  const [job, ...queue] = context.queue
  return { queue, drawn: keep(context.drawn, job.key, value) }
}

export type MarkdownActor = ActorRefFrom<typeof markdownMachine>
