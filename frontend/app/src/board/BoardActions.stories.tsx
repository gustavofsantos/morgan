import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { BoardActions } from './BoardActions'

const meta = {
  title: 'Whiteboard/Ações',
  component: BoardActions,
  decorators: [staged(120)],
  args: { zoom: 1, onZoomReset: fn(), onAddNote: fn(), onAddDiagram: fn(), onFind: fn() },
  argTypes: { zoom: { control: { type: 'range', min: 0.25, max: 2, step: 0.05 } } },
} satisfies Meta<typeof BoardActions>

export default meta
type Story = StoryObj<typeof meta>

/** ⌘K, the zoom (click resets to 100%), "+ Diagrama" and "+ Nota", top right. */
export const Normal: Story = {}

/** Zoomed all the way out. */
export const Afastado: Story = { args: { zoom: 0.25 } }

/** Zoomed all the way in. */
export const Aproximado: Story = { args: { zoom: 2 } }
