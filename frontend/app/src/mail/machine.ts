import type { Morgan, MorganClient } from '@morgan/client'
import type { Agent, ThreadContent, ThreadSummary } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, enqueueActions, fromCallback, fromPromise, sendParent, setup } from 'xstate'

import { message } from '../actors'
import type { CommandCheck } from './CommandResult'
import { initOf } from './draft'
import type { Draft, Job, Landed } from './jobs'
import { doneText, perform } from './jobs'
import type { View } from './views'
import { agentOf, INBOX, mailboxOf, shown } from './views'

export interface MailContext {
  morgan: Morgan
  agents: Agent[]
  threads: ThreadSummary[]
  view: View
  /** The thread open on the right, and its messages once loaded. */
  thread: string | null
  content: ThreadContent | null
  /** The inline "Forward to" box is open under the thread. */
  forwarding: boolean
  /** A new thread is being written in the mailbox on screen. */
  composing: boolean
  /** An agent's settings are open: its id, or `new`. */
  editing: string | null
  /** The command's Test for the settings open, if one ran since they opened. */
  check: CommandCheck | null
  loaded: boolean
}

export type MailEvent =
  | { type: 'show'; view: View }
  | { type: 'tab'; tab: View['tab'] }
  | { type: 'pick'; thread: string }
  | { type: 'compose'; on: boolean }
  | { type: 'forwarding'; on: boolean }
  /** Opens an agent's settings; null, a new agent's. */
  | { type: 'edit'; agent: string | null }
  | { type: 'closeEdit' }
  | { type: 'key'; key: string }
  | { type: 'act'; job: Job }
  | { type: 'heard' }
  /** Runs the command of the settings open, as the form has it now. */
  | { type: 'test'; draft: Draft }
  | { type: 'tested'; editing: string | null; check: CommandCheck }

/** Mailbox changes from the daemon, and a new connection, make the lists load again. */
const hear = fromCallback<{ type: 'noop' }, { client: MorganClient }, { type: 'heard' }>(({ sendBack, input }) =>
  input.client.subscribe((signal) => {
    if (signal.kind === 'reconnected' || (signal.kind === 'event' && signal.event.mailboxes.length > 0)) sendBack({ type: 'heard' })
  }))

/** The command's Test can take as long as an agent's answer, so it runs beside the screen's other work. */
const test = fromCallback<{ type: 'noop' }, { morgan: Morgan; editing: string | null; draft: Draft }, MailEvent>(({ sendBack, input }) => {
  const { morgan, editing, draft } = input
  morgan.mail.testAgent(initOf(draft))
    .then((result) => sendBack({ type: 'tested', editing, check: { status: 'done', result } }))
    .catch((error: unknown) => sendBack({ type: 'tested', editing, check: { status: 'error', text: message(error) } }))
})

const load = fromPromise(async ({ input }: { input: { morgan: Morgan; thread: string | null } }) => {
  const [agents, threads] = await Promise.all([input.morgan.mail.listAgents(), input.morgan.mail.listThreads()])
  const content = input.thread == null ? null : await input.morgan.mail.openThread(input.thread).catch(() => null)
  return { agents, threads, content }
})

const act = fromPromise(async ({ input }: { input: { context: MailContext; job: Job } }) => {
  const { context, job } = input
  const where = { agent: context.content?.thread.agentId ?? agentOn(context), thread: context.thread }
  const out = await perform(context.morgan, where, job)
  return { out, text: doneText(job, (id) => agentOf(context.agents, id)?.mailbox ?? id) }
})

/** The mailbox on screen, if one is. */
const agentOn = (context: MailContext) => (context.view.kind === 'agent' ? context.view.agent : null)

/** Where a done job leaves the screen. */
function landed(context: MailContext, out: Landed): Partial<MailContext> {
  if (out.agent !== undefined) return { view: out.agent == null ? INBOX : mailboxOf(out.agent), thread: null, content: null, editing: null, check: null }
  if (out.thread != null) return { thread: out.thread, composing: false }
  return { forwarding: false, composing: false, editing: context.editing === 'new' ? null : context.editing }
}

/** The mailboxes, their threads and the one open; and the person's replies, forwards and agent settings. */
export const mailMachine = setup({
  types: {
    context: {} as MailContext,
    events: {} as MailEvent,
    input: {} as { morgan: Morgan },
  },
  actors: { hear, load, act, test },
  actions: {
    choose: assign(({ context, event }) => {
      if (event.type === 'show') return { view: event.view, thread: null, content: null, forwarding: false, composing: false, editing: null, check: null }
      if (event.type === 'tab') return { view: { ...context.view, tab: event.tab } as View }
      if (event.type === 'pick') return { thread: event.thread, forwarding: false, composing: false, editing: null, check: null }
      return {}
    }),
    test: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'test' || context.check?.status === 'running') return
      enqueue.assign({ check: { status: 'running' } })
      enqueue.spawnChild('test', { input: { morgan: context.morgan, editing: context.editing, draft: event.draft } })
    }),
    tested: assign(({ context, event }) => {
      if (event.type !== 'tested' || event.editing !== context.editing || context.check?.status !== 'running') return {}
      return { check: event.check }
    }),
    key: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'key' || context.content == null) return
      if (event.key === 'f') enqueue.assign({ forwarding: true })
      if (event.key === 'r') enqueue.raise({ type: 'act', job: { do: 'resolve', resolved: context.content.thread.resolvedAt == null } })
    }),
  },
}).createMachine({
  id: 'mail',
  context: ({ input }) => ({
    morgan: input.morgan, agents: [], threads: [], view: INBOX, thread: null, content: null,
    forwarding: false, composing: false, editing: null, check: null, loaded: false,
  }),
  invoke: { src: 'hear', input: ({ context }) => ({ client: context.morgan.client }) },
  on: {
    show: { target: '.loading', actions: 'choose' },
    tab: { actions: 'choose' },
    pick: { target: '.loading', actions: 'choose' },
    compose: { actions: assign(({ event }) => ({ composing: event.on, thread: null, content: null, editing: null })) },
    forwarding: { actions: assign({ forwarding: ({ event }) => event.on }) },
    edit: { actions: assign(({ event }) => ({ editing: event.agent ?? 'new', composing: false, check: null })) },
    closeEdit: { actions: assign({ editing: null, check: null }) },
    test: { actions: 'test' },
    tested: { actions: 'tested' },
    key: { actions: 'key' },
  },
  initial: 'loading',
  states: {
    loading: {
      invoke: {
        src: 'load',
        input: ({ context }) => ({ morgan: context.morgan, thread: context.thread }),
        onDone: { target: 'ready', actions: assign(({ event }) => ({ ...event.output, loaded: true })) },
        onError: 'ready',
      },
      on: { heard: { target: 'loading', reenter: true }, act: 'acting' },
    },
    ready: {
      on: { heard: 'loading', act: 'acting' },
    },
    acting: {
      invoke: {
        src: 'act',
        input: ({ context, event }) => ({ context, job: event.type === 'act' ? event.job : { do: 'reply', body: '' } }),
        onDone: {
          target: 'loading',
          actions: enqueueActions(({ context, event, enqueue }) => {
            enqueue.assign(landed(context, event.output.out))
            const { text, out } = event.output
            if (text != null) enqueue.sendParent({ type: 'toast', text, changes: out.changes })
          }),
        },
        onError: { target: 'loading', actions: sendParent(({ event }) => ({ type: 'toast', text: message(event.error) })) },
      },
    },
  },
})

export type MailActor = ActorRefFrom<typeof mailMachine>

/** The threads the list shows now. */
export const listed = (context: MailContext) => shown(context.threads, context.view)

