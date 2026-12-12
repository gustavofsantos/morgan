import type { Board } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { Sidebar } from './Sidebar'

type Where = 'home' | 'summer' | 'tasks'

interface Args {
  where: Where
  /** An agent is writing on the summer board. */
  busy: boolean
  /** Enough boards to scroll. */
  many: boolean
  onHome: () => void
  onOpen: (id: string) => void
  onNew: () => void
  onConnect: () => void
  onSettings: () => void
  onFind: () => void
}

const MORE = ['Campanha do dia dos pais', 'Fornecedores de tecido', 'Coleção de inverno', 'Fotos do catálogo', 'Atendimento no fim de ano',
  'Metas do trimestre', 'Loja física: reforma', 'Ideias para o blog']

/** The sample's boards, then more made from them, to fill the menu. */
const fill = (boards: Board[]) => [...boards, ...MORE.map((title, at) => ({ ...boards[at % boards.length], id: `mais-${at}`, title }))]

const meta = {
  title: 'Peças/Menu',
  parameters: { docs: { description: { component: 'The side menu: ⌘K, Início, the boards, Novo quadro, Conectar um agente and Configurações.' } } },
  decorators: [staged(560)],
  args: {
    where: 'summer', busy: false, many: false,
    onHome: fn(), onOpen: fn(), onNew: fn(), onConnect: fn(), onSettings: fn(), onFind: fn(),
  },
  argTypes: { where: { control: 'inline-radio', options: ['home', 'summer', 'tasks'] } },
  render: ({ where, busy, many, ...args }, context) => {
    const { boards, sample } = shopOf(context)
    const current = where === 'home' ? null : sample[where].id
    return <Sidebar {...args} boards={many ? fill(boards) : boards} current={current} busy={new Set(busy ? [sample.summer.id] : [])} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** On a board: that board is marked. */
export const NumQuadro: Story = { name: 'Num quadro' }

/** On Início. */
export const NoInicio: Story = { name: 'No Início', args: { where: 'home' } }

/** The orange dot next to a board an agent is writing to. */
export const AgenteEscrevendo: Story = { name: 'Agente escrevendo', args: { busy: true } }

/** More boards than fit. */
export const MuitosQuadros: Story = { name: 'Muitos quadros', args: { many: true } }
