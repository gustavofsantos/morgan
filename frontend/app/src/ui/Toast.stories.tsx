import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { Toast } from './Toast'

const meta = {
  title: 'Peças/Aviso',
  component: Toast,
  decorators: [staged(160)],
  args: { toast: { text: 'Address copied', changes: [] }, onUndo: fn(), onOpen: fn() },
} satisfies Meta<typeof Toast>

export default meta
type Story = StoryObj<typeof meta>

/** A plain notice. */
export const Simples: Story = {}

/** Something was removed: Desfazer for 8 seconds. */
export const ComDesfazer: Story = { name: 'Com Desfazer', args: { toast: { text: 'Deleted 1 note', changes: ['c1'] } } }

/** A note sent to a taskboard: Desfazer and the way back to the whiteboard. */
export const NotaEnviada: Story = {
  name: 'Nota enviada',
  args: { toast: { text: 'Note moved to Tarefas da liquidação', changes: ['c1'], open: { board: 'b1', label: 'See on the whiteboard' } } },
}

/** An agent finished: everything it changed goes back as one. */
export const AgenteTerminou: Story = { name: 'Agente terminou', args: { toast: { text: 'Claude Code changed 3 notes', changes: ['c1', 'c2', 'c3'] } } }

/** Nothing to say. */
export const Nenhum: Story = { args: { toast: null } }
