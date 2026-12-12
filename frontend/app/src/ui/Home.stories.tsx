import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { Home } from './Home'

interface Args {
  /** The boards have arrived (before that, Início shows nothing rather than "Nenhum quadro ainda"). */
  loaded: boolean
  /** The menu is closed, so the grid starts at the left. */
  wide: boolean
  /** No boards at all. */
  empty: boolean
  /** An agent is writing on the first board. */
  busy: boolean
  onOpen: (id: string) => void
  onRemove: (id: string) => void
}

const meta = {
  title: 'Telas/Início',
  parameters: { docs: { description: { component: 'Início: the boards, most recent first, with a thumbnail, kind, count and age. Data: the sample shop.' } } },
  decorators: [staged(640)],
  args: { loaded: true, wide: false, empty: false, busy: false, onOpen: fn(), onRemove: fn() },
  render: ({ empty, busy, ...args }, context) => {
    const shop = shopOf(context)
    const boards = empty ? [] : shop.boards
    const writing = new Set(busy ? [shop.boards[0].id] : [])
    return <Home {...args} boards={boards} thumbs={shop.thumbs} busy={writing} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** The sample shop's boards, most recent first, each with its thumbnail, kind, count and age. */
export const Quadros: Story = {}

/** With the menu closed the grid takes the whole width. */
export const SemMenu: Story = { name: 'Sem menu', args: { wide: true } }

/** The orange dot on a board an agent is writing to. */
export const AgenteEscrevendo: Story = { name: 'Agente escrevendo', args: { busy: true } }

/** Nothing yet: what to do about it. */
export const Vazio: Story = { args: { empty: true } }

/** Still loading: nothing, so an empty Início does not flash. */
export const Carregando: Story = { args: { empty: true, loaded: false } }
