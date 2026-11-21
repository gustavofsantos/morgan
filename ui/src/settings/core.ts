// The only module that calls the core for settings. Field names stay snake_case, like the
// TOML keys and the `settings.read` MCP tool: the app and agents share one shape.
import { invokeCore } from '../transport'

export type SettingsState = {
  path: string
  /** Set when the config file cannot be used; values are then defaults and saving is refused. */
  error: string | null
  settings: { data_dir: string | null; canvas: { grid: boolean } }
  data_dir: {
    active: string
    next: string
    /** What chose `next`: `env` (MORGAN_DATA_DIR), `config` or `default`. */
    source: 'env' | 'config' | 'default'
    restart_required: boolean
    store_exists_at_next: boolean
  }
  /** Compare-only token for polling. */
  revision: string
}

/** A partial change: a missing field stays, `data_dir: null` removes the key. */
export type SettingsUpdate = { data_dir?: string | null; canvas_grid?: boolean }

function checked(state: SettingsState | undefined): SettingsState {
  if (!state?.settings) throw new Error('settings are unavailable')
  return state
}

export const readSettings = async () => checked(await invokeCore<SettingsState>('read_settings'))
export const updateSettings = async (update: SettingsUpdate) =>
  checked(await invokeCore<SettingsState>('update_settings', { update }))
/** Resolves to null while the file is unchanged since `revision`. */
export const pollSettings = (revision: string) => invokeCore<SettingsState | null>('poll_settings', { revision })
