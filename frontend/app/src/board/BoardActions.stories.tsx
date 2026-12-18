import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { BoardActions } from './BoardActions'

const meta = {
  title: 'Whiteboard/Ações',
  component: BoardActions,
  decorators: [staged(120)],
  args: { zoom: 1, send: fn() },
} satisfies Meta<typeof BoardActions>

export default meta
type Story = StoryObj<typeof meta>

/** The zoom bottom left; "+ Diagram" and "+ Note" top right. */
export const Normal: Story = {}
