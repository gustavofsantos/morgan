import type { Morgan, MorganClient } from '@morgan/client'
import type { Agent, Board, Project } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, enqueueActions, fromCallback, fromPromise, sendParent, setup } from 'xstate'

import { message } from '../actors'
import type { Job, Landed } from './jobs'
import { doneText, perform } from './jobs'
import type { Field } from './views'

export interface ProjectsContext {
  morgan: Morgan
  projects: Project[]
  agents: Agent[]
  boards: Board[]
  /** The project on the right. */
  open: string | null
  /** The form on the right: a new project, or the open one's name and description. */
  form: 'new' | 'rename' | null
  /** The kind of link being added under the open project. */
  adding: Field | null
  loaded: boolean
}

export type ProjectsEvent =
  | { type: 'show' }
  | { type: 'pick'; project: string }
  | { type: 'form'; form: ProjectsContext['form'] }
  | { type: 'adding'; field: Field | null }
  | { type: 'act'; job: Job }
  | { type: 'heard' }

/** A change to projects, agents or boards, and a new connection, make the lists load again: a project shows all three. */
const hear = fromCallback<{ type: 'noop' }, { client: MorganClient }, { type: 'heard' }>(({ sendBack, input }) =>
  input.client.subscribe((signal) => {
    if (signal.kind === 'reconnected') sendBack({ type: 'heard' })
    else if (signal.kind === 'event' && signal.event.projects.length + signal.event.mailboxes.length + signal.event.boards.length > 0) sendBack({ type: 'heard' })
  }))

const load = fromPromise(async ({ input }: { input: { morgan: Morgan } }) => {
  const { morgan } = input
  const [projects, agents, boards] = await Promise.all([morgan.projects.list(), morgan.mail.listAgents(), morgan.listBoards()])
  return { projects, agents, boards }
})

const act = fromPromise(async ({ input }: { input: { context: ProjectsContext; job: Job } }) => ({
  out: await perform(input.context.morgan, input.context.projects, input.job),
  text: doneText(input.job),
}))

/** Where a done job leaves the screen. */
function landed(out: Landed): Partial<ProjectsContext> {
  return out.project === undefined ? { form: null, adding: null } : { open: out.project, form: null, adding: null }
}

/** The projects, what they link, and the person's links and unlinks. */
export const projectsMachine = setup({
  types: {
    context: {} as ProjectsContext,
    events: {} as ProjectsEvent,
    input: {} as { morgan: Morgan },
  },
  actors: { hear, load, act },
}).createMachine({
  id: 'projects',
  context: ({ input }) => ({ morgan: input.morgan, projects: [], agents: [], boards: [], open: null, form: null, adding: null, loaded: false }),
  invoke: { src: 'hear', input: ({ context }) => ({ client: context.morgan.client }) },
  on: {
    show: { target: '.loading', actions: assign({ form: null }) },
    pick: { actions: assign(({ event }) => ({ open: event.project, form: null, adding: null })) },
    form: { actions: assign(({ event }) => ({ form: event.form, adding: null })) },
    adding: { actions: assign(({ event }) => ({ adding: event.field })) },
  },
  initial: 'loading',
  states: {
    loading: {
      invoke: {
        src: 'load',
        input: ({ context }) => ({ morgan: context.morgan }),
        onDone: {
          target: 'ready',
          actions: assign(({ context, event }) => {
            const { projects } = event.output
            const open = projects.some((each) => each.id === context.open) ? context.open : projects[0]?.id ?? null
            return { ...event.output, open, loaded: true }
          }),
        },
        onError: 'ready',
      },
      on: { heard: { target: 'loading', reenter: true }, act: 'acting' },
    },
    ready: { on: { heard: 'loading', act: 'acting' } },
    acting: {
      invoke: {
        src: 'act',
        input: ({ context, event }) => ({ context, job: event.type === 'act' ? event.job : { do: 'archive', project: '' } }),
        onDone: {
          target: 'loading',
          actions: enqueueActions(({ event, enqueue }) => {
            enqueue.assign(landed(event.output.out))
            const { text, out } = event.output
            if (text != null) enqueue.sendParent({ type: 'toast', text, changes: out.changes })
          }),
        },
        onError: { target: 'loading', actions: sendParent(({ event }) => ({ type: 'toast', text: message(event.error) })) },
      },
    },
  },
})

export type ProjectsActor = ActorRefFrom<typeof projectsMachine>
