import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { staged } from '../stories/Stage'
import { Select } from './Select'

const COLUMNS = [
  { id: 'talvez', label: 'Talvez' },
  { id: 'fazendo', label: 'Fazendo' },
  { id: 'feito', label: 'Feito' },
  { id: 'depois', label: 'Depois' },
]

const meta = {
  title: 'Peças/Seleção',
  component: Select,
  decorators: [staged(200)],
  args: { label: 'Coluna', value: 'talvez', options: COLUMNS, onChange: fn() },
} satisfies Meta<typeof Select>

export default meta
type Story = StoryObj<typeof meta>

/** One choice from a short list. The menu is Morgan's, not the browser's. */
export const Simples: Story = {}

/** The menu open, with the current choice checked. Esc closes it again before the story ends, so no menu outlives it. */
export const Aberta: Story = {
  name: 'Aberta',
  args: { value: 'fazendo' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('combobox', { name: 'Coluna' }))
    await within(document.body).findByRole('option', { name: 'Fazendo' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(document.body).queryByRole('listbox')).toBeNull())
  },
}
