import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Knowledge } from './Knowledge'

const meta = {
  title: 'Screens/Knowledge',
  component: Knowledge,
  args: { openBoard: fn(), goHome: fn() },
  parameters: { docs: { description: { component: 'Every document across boards, filtered by tag, placement and text. Runs against the in-memory fake core.' } } },
} satisfies Meta<typeof Knowledge>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Empty: Story = { parameters: { core: { items: [], itemTags: [] } } }
