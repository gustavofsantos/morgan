import type { SettingsState } from './core'

export function settingsState(change: Partial<SettingsState> = {}): SettingsState {
  return {
    path: '/home/u/.config/morgan/config.toml',
    error: null,
    settings: { data_dir: null, canvas: { grid: true } },
    data_dir: {
      active: '/home/u/.local/share/morgan',
      next: '/home/u/.local/share/morgan',
      source: 'default',
      restart_required: false,
      store_exists_at_next: true,
    },
    revision: 'r1',
    ...change,
  }
}
