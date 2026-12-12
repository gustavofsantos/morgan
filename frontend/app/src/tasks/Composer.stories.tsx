import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { NOTE_COLORS } from '../board/colors'
import { Composer } from './Composer'

const meta = {
  title: 'Taskboard/Novo cartão',
  component: Composer,
  decorators: [(Story) => <div className="column" style={{ margin: 24 }}><Story /></div>],
  args: { color: 'yellow', chained: false, send: fn() },
  argTypes: { color: { control: 'select', options: NOTE_COLORS.map((color) => color.id) } },
} satisfies Meta<typeof Composer>

export default meta
type Story = StoryObj<typeof meta>

/** The card's colour and the swatches; Enter saves, Shift+Enter breaks the line, Esc cancels. */
export const Novo: Story = {}

/** The next card after one was saved, in the last colour chosen. */
export const Proximo: Story = { name: 'Próximo', args: { chained: true, color: 'blue' } }
