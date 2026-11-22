import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { SettingsDialog } from './SettingsDialog'
import { settingsState } from './fixtures'
import type { SettingsContext } from './settingsMachine'
import { useSettings, type Settings } from './useSettings'

const open = (change: Partial<SettingsContext> = {}): Settings => ({
  send: fn(),
  context: { view: settingsState(), open: true, draft: '', dirty: false, pending: {}, message: null, saved: false, ...change },
})

const meta = {
  title: 'Settings/SettingsDialog',
  component: SettingsDialog,
  parameters: { docs: { description: { component: 'The config-file settings: canvas and storage. The static stories draw one state each; **Interactive** runs the real machine against the fake core (Ctrl or ⌘ + , toggles it).' } } },
} satisfies Meta<typeof SettingsDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = { args: { settings: open() } }

/** Grid off, data folder set in the file. */
export const CustomFolder: Story = {
  args: { settings: open({ view: settingsState({ settings: { data_dir: '/data/morgan', canvas: { grid: false } }, data_dir: { active: '/home/u/.local/share/morgan', next: '/data/morgan', source: 'config', restart_required: true, store_exists_at_next: false } }) }) },
}

/** `MORGAN_DATA_DIR` wins over the file, so the field is locked. */
export const FolderFromEnvironment: Story = {
  args: { settings: open({ view: settingsState({ data_dir: { active: '/srv/morgan', next: '/srv/morgan', source: 'env', restart_required: false, store_exists_at_next: true } }) }) },
}

/** The config file cannot be read: defaults show and saving is refused. */
export const InvalidFile: Story = { args: { settings: open({ view: settingsState({ error: 'expected `=` at line 3, column 9' }) }) } }

export const SaveError: Story = { args: { settings: open({ draft: 'relative/path', dirty: true, message: 'The data folder must be an absolute path.' }) } }

function Live() {
  return <SettingsDialog settings={useSettings()} />
}

/** The real machine: change the grid or the data folder and watch it save. */
export const Interactive: Story = {
  args: { settings: open() },
  render: () => <Live />,
  play: async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true })) },
}
