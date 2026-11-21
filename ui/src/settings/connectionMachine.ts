import { isTauri, invoke } from '@tauri-apps/api/core'
import { assign, fromPromise, setup } from 'xstate'

export type ConnectionUsage = { label: string; url: string }

export type ConnectionView = {
  status: 'signed_out' | 'plan_disabled' | 'ready' | 'revoked' | 'usage_limit' | 'ineligible' | 'unavailable'
  email: string | null
  connected: boolean
  models: Array<{ id: string; display_name: string }>
  message: string | null
  usage: ConnectionUsage | null
  show_notice: boolean
}

export type ConnectionAction = 'read' | 'sign_in' | 'enable_plan' | 'sign_out' | 'acknowledge' | 'manage_usage'

async function requestConnection(action: ConnectionAction): Promise<ConnectionView | null> {
  if (!isTauri()) {
    return {
      status: 'unavailable', email: null, connected: false, models: [], usage: null, show_notice: false,
      message: 'ChatGPT sign-in is available in the desktop app.',
    }
  }
  return invoke<ConnectionView | null>('chatgpt_connection', { action })
}

type Context = { view: ConnectionView | null; action: ConnectionAction; error: string | null }

export const connectionMachine = setup({
  types: { context: {} as Context, events: {} as { type: 'REQUEST'; action: ConnectionAction } },
  actors: {
    request: fromPromise<ConnectionView | null, ConnectionAction>(({ input }) => requestConnection(input)),
  },
}).createMachine({
  initial: 'working',
  context: { view: null, action: 'read', error: null },
  states: {
    working: {
      invoke: {
        src: 'request',
        input: ({ context }) => context.action,
        onDone: {
          target: 'idle',
          actions: assign({
            view: ({ context, event }) => {
              if (event.output) return event.output
              if (context.action === 'acknowledge' && context.view) {
                return { ...context.view, show_notice: false }
              }
              return context.view
            },
          }),
        },
        onError: {
          target: 'idle',
          actions: assign({
            error: ({ event }) => typeof event.error === 'string' ? event.error : 'Could not update the ChatGPT connection.',
          }),
        },
      },
    },
    idle: {
      on: {
        REQUEST: {
          target: 'working',
          actions: assign({ action: ({ event }) => event.action, error: null }),
        },
      },
    },
  },
})
