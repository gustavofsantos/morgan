import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { CreateDiagram } from './CreateDiagram'

const meta = {
  title: 'Whiteboard/Novo diagrama',
  component: CreateDiagram,
  decorators: [staged(560)],
  args: {
    form: { title: '', purpose: '', template: 'arquitetura' },
    onChange: fn(),
    onSubmit: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof CreateDiagram>

export default meta
type Story = StoryObj<typeof meta>

/** "+ Diagrama" as it opens: no name, the first template chosen. */
export const Vazio: Story = {}

/** A name, a purpose and the Fluxo template chosen. */
export const Preenchido: Story = {
  args: { form: { title: 'Fluxo de cadastro', purpose: 'Como um cadastro vira conta ativa', template: 'fluxo' } },
}

/** The Em branco template: the diagram starts with no types. */
export const EmBranco: Story = {
  args: { form: { title: 'Desenho livre', purpose: '', template: 'vazio' } },
}
