import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { ConnectionUsageIndicator } from './ConnectionUsageIndicator'
import './settings.css'

const meta = {
  title: 'Settings/ConnectionUsageIndicator',
  component: ConnectionUsageIndicator,
  args: { usage: { label: '82% of this week used', url: 'https://example.com/usage' }, onManage: fn() },
  decorators: [(Story) => <div style={{ padding: 24 }}><Story /></div>],
} satisfies Meta<typeof ConnectionUsageIndicator>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const LimitReached: Story = { args: { usage: { label: 'Usage limit reached · resets Friday', url: 'https://example.com/usage' } } }
