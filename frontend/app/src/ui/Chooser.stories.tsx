import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { Chooser } from './Chooser'

const meta = {
  title: 'Painéis/Novo quadro',
  component: Chooser,
  decorators: [staged(520)],
  args: { onPick: fn(), onCancel: fn() },
} satisfies Meta<typeof Chooser>

export default meta
type Story = StoryObj<typeof meta>

/** "+ Novo quadro": choosing the kind creates the board at once; its name comes next. */
export const Escolher: Story = {}
