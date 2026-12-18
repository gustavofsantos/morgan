import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { ZoomControl } from './ZoomControl'

const meta = {
  title: 'Whiteboard/Zoom',
  component: ZoomControl,
  decorators: [staged(120)],
  args: { zoom: 1, send: fn() },
  argTypes: { zoom: { control: { type: 'range', min: 0.25, max: 2, step: 0.05 } } },
} satisfies Meta<typeof ZoomControl>

export default meta
type Story = StoryObj<typeof meta>

/** Zoom out, the level (a click goes back to 100%), zoom in and Fit, bottom left of the wall. */
export const Normal: Story = {}

/** Zoomed all the way out. */
export const Afastado: Story = { args: { zoom: 0.25 } }
