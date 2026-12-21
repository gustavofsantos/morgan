import type { Meta, StoryObj } from '@storybook/react-vite'

import { shopOf } from '../stories/shop'
import { Thumb } from './Thumb'

interface Args { board: 'summer' | 'returns' | 'tasks'; empty: boolean }

const meta = {
  title: 'Peças/Miniatura',
  parameters: { docs: { description: { component: "Home's picture of a board: a whiteboard's notes where they are, or a taskboard's statuses with their first tasks." } } },
  args: { board: 'summer', empty: false },
  argTypes: { board: { control: 'inline-radio', options: ['summer', 'returns', 'tasks'] } },
  render: ({ board, empty }, context) => {
    const shop = shopOf(context)
    const content = shop[board]
    return (
      <div style={{ width: 280, padding: 24 }}>
        <div className="card"><Thumb board={content.board} items={empty ? { notes: [], tasks: [] } : content} /></div>
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** A whiteboard: its notes where they are, in their colours. */
export const Whiteboard: Story = {}

/** A small whiteboard: the notes fill the picture. */
export const WhiteboardPequeno: Story = { name: 'Whiteboard pequeno', args: { board: 'returns' } }

/** A taskboard: its statuses with their first tasks. */
export const Taskboard: Story = { args: { board: 'tasks' } }

/** A board with nothing on it. */
export const Vazio: Story = { args: { empty: true } }
