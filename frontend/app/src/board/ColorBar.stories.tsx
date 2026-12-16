import type { NoteColor } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { NOTE_COLORS } from './colors'
import { ColorBar } from './ColorBar'

interface Args {
  current: NoteColor
  /** A stored note, not being written: "Enviar para taskboard" and "Remover" show. */
  canRemove: boolean
  /** There are taskboards to send to. */
  taskboards: boolean
  onColor: (color: NoteColor) => void
  onRemove: () => void
  onSend: (board: string | null) => void
  onAddendum: () => void
}

const meta = {
  title: 'Whiteboard/Barra de cores',
  parameters: { docs: { description: { component: 'The pill above the note being written or selected: the colours, Adicionar adendo, Enviar para taskboard and Remover.' } } },
  decorators: [staged(420)],
  args: { current: 'yellow', canRemove: true, taskboards: true, onColor: fn(), onRemove: fn(), onSend: fn(), onAddendum: fn() },
  argTypes: { current: { control: 'select', options: NOTE_COLORS.map((color) => color.id) } },
  render: ({ taskboards, ...args }, context) => {
    const boards = shopOf(context).boards.filter((board) => board.layout === 'taskboard')
    return <ColorBar {...args} at={{ x: 48, y: 72 }} camera={{ x: 0, y: 0, zoom: 1 }} viewport={{ w: 1200, h: 800 }} taskboards={taskboards ? boards : []} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Over a selected note. */
export const NotaSelecionada: Story = { name: 'Nota selecionada' }

/** Over a note being written: only the colours. */
export const NotaNova: Story = { name: 'Nota nova', args: { canRemove: false } }

/** "Enviar para taskboard" open: the taskboards, then a new one. */
export const EnviarAberto: Story = {
  name: 'Enviar para taskboard',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Enviar para taskboard'))
    await expect(within(canvasElement).getByRole('menuitem', { name: 'Tarefas da liquidação' })).toBeVisible()
  },
}

/** No taskboard yet: only "Novo taskboard". */
export const SemTaskboards: Story = {
  name: 'Sem taskboards',
  args: { taskboards: false },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByText('Enviar para taskboard'))
  },
}

/** "Adicionar adendo" asks for a strip under the selected note. */
export const AdicionarAdendo: Story = {
  name: 'Adicionar adendo',
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Adicionar adendo' }))
    await expect(args.onAddendum).toHaveBeenCalled()
  },
}
