import type { Note } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { CardSheet } from './CardSheet'
import type { TaskboardEvent } from './types'

interface Args {
  /** The card that came from the summer whiteboard. */
  sent: boolean
  send: (event: TaskboardEvent) => void
  onOrigin: (board: string) => void
}

const meta = {
  title: 'Taskboard/Cartão aberto',
  parameters: { docs: { description: { component: 'An open card, 560 px over the dimmed board: the title in bold and the rest below, then column, colours and Excluir.' } } },
  decorators: [staged(520)],
  args: { sent: false, send: fn(), onOrigin: fn() },
  render: ({ sent, ...args }, context) => {
    const { tasks, sample } = shopOf(context)
    const card = tasks.notes.find((note) => (sent ? note.originBoardId != null : note.text.startsWith('Fotos'))) as Note
    return <CardSheet {...args} card={card} board={tasks.board} origin={sent ? sample.summer.title : null} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** A card with a title and more text. */
export const Cartao: Story = { name: 'Cartão' }

/** A card sent from a whiteboard: "Veio de" goes back to it. */
export const VeioDeUmWhiteboard: Story = { name: 'Veio de um whiteboard', args: { sent: true } }
