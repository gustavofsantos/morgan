// Settings: one TOML file that people, the app and agents all edit. The machine keeps the
// last view of that file, follows outside edits by polling, and saves each change at once.
// `read`, `save`, `watch` and `shortcut` are provided by useSettings (and by tests).
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { SettingsState, SettingsUpdate } from './core'

export const WATCH_INTERVAL_MS = 1000

export type SettingsContext = {
  view: SettingsState | null
  open: boolean
  /** The data-folder field. Follows the file until the person starts typing. */
  draft: string
  dirty: boolean
  /** The change being saved. */
  pending: SettingsUpdate
  /** The last save error, e.g. a relative data folder. */
  message: string | null
  saved: boolean
}

export type SettingsEvent =
  | { type: 'OPEN' }
  | { type: 'CLOSE' }
  | { type: 'TOGGLE' }
  | { type: 'SET_GRID'; value: boolean }
  | { type: 'DRAFT'; text: string }
  | { type: 'APPLY_DATA_DIR' }
  | { type: 'USE_DEFAULT_DATA_DIR' }
  | { type: 'SYNC'; view: SettingsState }

const draftOf = (view: SettingsState) => view.settings.data_dir ?? ''
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const settingsMachine = setup({
  types: { context: {} as SettingsContext, events: {} as SettingsEvent },
  guards: {
    editable: ({ context }) => context.view !== null && context.view.error === null,
    fieldEditable: ({ context }) =>
      context.view !== null && context.view.error === null && context.view.data_dir.source !== 'env',
  },
  actors: {
    read: fromPromise<SettingsState>(async () => {
      throw new Error('settings: no read actor provided')
    }),
    save: fromPromise<SettingsState, { update: SettingsUpdate }>(async () => {
      throw new Error('settings: no save actor provided')
    }),
    /** Sends SYNC when the file changed outside the app. Stops with the machine. */
    watch: fromCallback<SettingsEvent, { revision: string }>(() => undefined),
    /** Sends TOGGLE for the settings shortcut (⌘, on macOS, Ctrl+, elsewhere) and OPEN for `requestSettings()`. */
    shortcut: fromCallback<SettingsEvent>(() => undefined),
  },
}).createMachine({
  id: 'settings',
  context: { view: null, open: false, draft: '', dirty: false, pending: {}, message: null, saved: false },
  initial: 'loading',
  invoke: { src: 'shortcut' },
  states: {
    // No spinner: the board shows with default values until the file has been read.
    loading: {
      invoke: {
        src: 'read',
        onDone: {
          target: 'ready',
          actions: assign(({ event }) => ({ view: event.output, draft: draftOf(event.output) })),
        },
        // Outside the app there is no core; the defaults stay.
        onError: 'unavailable',
      },
    },
    unavailable: {},
    ready: {
      initial: 'idle',
      invoke: { src: 'watch', input: ({ context }) => ({ revision: context.view?.revision ?? '' }) },
      on: {
        SYNC: {
          actions: assign(({ context, event }) => ({
            view: event.view,
            draft: context.dirty ? context.draft : draftOf(event.view),
          })),
        },
        OPEN: { actions: assign({ open: true, saved: false, message: null }) },
        TOGGLE: { actions: assign(({ context }) => ({ open: !context.open, saved: false, message: null })) },
        CLOSE: { actions: assign({ open: false }) },
        DRAFT: { actions: assign(({ event }) => ({ draft: event.text, dirty: true, message: null })) },
        SET_GRID: {
          guard: 'editable',
          target: '.saving',
          reenter: true,
          actions: assign(({ event }) => ({ pending: { canvas_grid: event.value } })),
        },
        APPLY_DATA_DIR: {
          guard: 'fieldEditable',
          target: '.saving',
          reenter: true,
          actions: assign(({ context }) => ({ pending: { data_dir: context.draft.trim() || null } })),
        },
        USE_DEFAULT_DATA_DIR: {
          guard: 'fieldEditable',
          target: '.saving',
          reenter: true,
          actions: assign({ pending: { data_dir: null } }),
        },
      },
      states: {
        idle: {},
        saving: {
          invoke: {
            src: 'save',
            input: ({ context }) => ({ update: context.pending }),
            onDone: {
              target: 'idle',
              actions: assign(({ event }) => ({
                view: event.output,
                draft: draftOf(event.output),
                dirty: false,
                message: null,
                saved: true,
              })),
            },
            onError: {
              target: 'idle',
              actions: assign(({ event }) => ({ message: reason(event.error), saved: false })),
            },
          },
        },
      },
    },
  },
})
