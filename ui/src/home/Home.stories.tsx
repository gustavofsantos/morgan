import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Home } from './Home'

const meta = {
  title: 'Screens/Home',
  component: Home,
  args: { openBoard: fn(), openKnowledge: fn() },
  parameters: { docs: { description: { component: 'Whiteboards: every board, filtered from the Organize nav. Runs against the in-memory fake core, so create, rename, pin, archive, duplicate and tagging all work.' } } },
} satisfies Meta<typeof Home>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** Nothing created yet: the one action that fixes it. */
export const Empty: Story = { parameters: { core: { boards: [], tags: [], itemTags: [], items: [] } } }

/** Boards exist but no tags: the nav shows no tree. */
export const NoTags: Story = { parameters: { core: { tags: [], itemTags: [] } } }

export const WithNotice: Story = { args: { notice: 'That board is no longer available.' } }
