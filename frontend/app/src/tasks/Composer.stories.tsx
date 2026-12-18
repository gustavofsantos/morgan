import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { Composer } from './Composer'

const meta = {
  title: 'Kanban/New card',
  component: Composer,
  decorators: [(Story) => <div className="column" style={{ margin: 24 }}><Story /></div>],
  args: { priority: 'normal', chained: false, send: fn() },
  argTypes: { priority: { control: 'inline-radio', options: ['low', 'normal', 'important'] } },
} satisfies Meta<typeof Composer>

export default meta
type Story = StoryObj<typeof meta>

/** Title, an optional description and the priority; Enter adds, Shift+Enter adds and opens the next, Esc cancels. */
export const New: Story = {}

/** The next card after one was added, with the last priority chosen. */
export const Next: Story = { args: { chained: true, priority: 'important' } }
