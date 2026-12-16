import type { Morgan } from '@morgan/client'
import type { Board, BoardContent } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { action } from 'storybook/actions'
import { expect, fn, userEvent, within } from 'storybook/test'

import { addendaMachine } from '../addenda/machine'
import { childOf } from '../stories/harness'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { taskboardMachine } from './machine'
import { Taskboard } from './Taskboard'

interface Alone { morgan: Morgan; content: BoardContent; boards: Board[]; sidebar: boolean; agentNotes: ReadonlySet<string> }

/** The taskboard machine with its content, under a stand-in for the app that logs what it asks. */
function TaskboardAlone({ morgan, content, ...props }: Alone) {
  const [actor] = useState(() => {
    const child = childOf(taskboardMachine, { morgan, boardId: content.board.id }, action('app'))
    child.send({ type: 'content', content })
    return child
  })
  const [addenda] = useState(() => childOf(addendaMachine, { morgan }, action('app')))
  return <Taskboard {...props} actor={actor} addenda={addenda} onFind={fn()} onOpenBoard={fn()} />
}

interface Args {
  empty: boolean
  /** The menu is open, so the columns start after it. */
  sidebar: boolean
  agent: boolean
}

const meta = {
  title: 'Taskboard/Taskboard',
  parameters: { docs: { description: { component: 'The taskboard with its real machine over the sample shop: Talvez, Fazendo, Feito and Depois. What it asks of the app shows in Actions.' } } },
  decorators: [staged(640)],
  args: { empty: false, sidebar: false, agent: false },
  render: ({ empty, agent, sidebar }, context) => {
    const shop = shopOf(context)
    const content = empty ? { ...shop.tasks, notes: [] } : shop.tasks
    const agentNotes = new Set(agent ? shop.tasks.notes.slice(0, 2).map((note) => note.id) : [])
    return <TaskboardAlone key={String(empty)} morgan={shop.morgan} content={content} boards={shop.boards} sidebar={sidebar} agentNotes={agentNotes} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Cards in every column, Depois folded. */
export const ComCartoes: Story = { name: 'Com cartões' }

/** Nothing yet: "Escreva o primeiro cartão" in Talvez. */
export const Vazio: Story = { args: { empty: true } }

/** With the menu open, the columns start after it. */
export const ComMenu: Story = { name: 'Com menu', args: { sidebar: true } }

/** Cards an agent is writing. */
export const AgenteEditando: Story = { name: 'Agente editando', args: { agent: true } }

/** "+ Cartão" opens the composer at the top of Talvez. */
export const NovoCartao: Story = {
  name: 'Novo cartão',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: '+ Cartão' }))
    await within(canvasElement).findByLabelText('Novo cartão')
  },
}

/** A click opens the card over the board. */
export const CartaoAberto: Story = {
  name: 'Cartão aberto',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByText('Definir datas da liquidação'))
    await within(canvasElement).findByRole('dialog', { name: 'Cartão' })
  },
}

/** The card sent from the summer board has an addendum: a sheet under it; open, the stack pushes the cards below. */
export const CartaoComAdendos: Story = {
  name: 'Cartão com adendos',
  play: async ({ canvasElement }) => {
    const card = (await within(canvasElement).findByText('Avisar o atendimento sobre as trocas')).closest('.task-wrap') as HTMLElement
    await userEvent.click(card.querySelector('.addenda-sheets') as HTMLElement)
    await expect(within(card).getByRole('group', { name: 'Adendos' })).toBeVisible()
  },
}
