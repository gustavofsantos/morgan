import type { Morgan } from '@morgan/client'
import type { Settings } from '@morgan/protocol'
import type { ActorRefFrom } from 'xstate'
import { assign, fromPromise, sendParent, setup } from 'xstate'

export interface SettingsContext {
  morgan: Morgan
  /** What Configurações shows; null until it arrives. */
  settings: Settings | null
  failed: boolean
}

export type SettingsEvent = { type: 'export' } | { type: 'copyPath' } | { type: 'close' }

/** What Configurações asks of the app. */
export type SettingsOut =
  | { type: 'toast'; text: string }
  | { type: 'copyText'; text: string; done: string }
  | { type: 'closeSettings' }

/** `morgan-export-2026-12-12.json`, by the day on this computer. */
export function exportName(at: number): string {
  const day = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `morgan-export-${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}.json`
}

const load = fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.settings())

/** Takes every board as it is now and saves it where downloads go; answers with where. */
const exportBoards = fromPromise(async ({ input }: { input: { morgan: Morgan } }) => {
  const data = await input.morgan.export()
  return input.morgan.client.saveFile(exportName(data.exportedAt), `${JSON.stringify(data, null, 2)}\n`)
})

/** Configurações (⌘,): where the data lives, exporting it, and the agents that wrote. */
export const settingsMachine = setup({
  types: {
    context: {} as SettingsContext,
    events: {} as SettingsEvent,
    input: {} as { morgan: Morgan },
  },
  actors: { load, exportBoards },
  actions: {
    tell: sendParent((_, params: SettingsOut) => params),
  },
}).createMachine({
  id: 'settings',
  context: ({ input }) => ({ morgan: input.morgan, settings: null, failed: false }),
  initial: 'loading',
  on: { close: { actions: sendParent({ type: 'closeSettings' }) } },
  states: {
    loading: {
      invoke: {
        src: 'load',
        input: ({ context }) => ({ morgan: context.morgan }),
        onDone: { target: 'ready', actions: assign({ settings: ({ event }) => event.output }) },
        onError: { target: 'ready', actions: assign({ failed: true }) },
      },
    },
    ready: {
      on: {
        export: 'exporting',
        copyPath: {
          guard: ({ context }) => context.settings?.database != null,
          actions: sendParent(({ context }) => ({ type: 'copyText', text: context.settings?.database ?? '', done: 'Caminho copiado' })),
        },
      },
    },
    exporting: {
      invoke: {
        src: 'exportBoards',
        input: ({ context }) => ({ morgan: context.morgan }),
        onDone: { target: 'ready', actions: sendParent(({ event }) => ({ type: 'toast', text: `Quadros exportados para ${event.output}` })) },
        onError: { target: 'ready', actions: { type: 'tell', params: { type: 'toast', text: 'Não consegui exportar os quadros' } } },
      },
    },
  },
})

export type SettingsActor = ActorRefFrom<typeof settingsMachine>
