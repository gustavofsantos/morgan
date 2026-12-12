import type { Morgan } from '@morgan/client'
import type { Board } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { action } from 'storybook/actions'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { childOf } from '../stories/harness'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { Finder } from './Finder'
import { finderMachine } from './machine'

interface Alone { morgan: Morgan; boards: Board[]; board: Board | null }

/** The palette's machine under a stand-in for the app: what it asks for (open, run a command, close) shows in Actions. */
function FinderAlone({ morgan, boards, board }: Alone) {
  const [actor] = useState(() => childOf(finderMachine, { morgan, boards, here: { board } }, action('app')))
  return <Finder actor={actor} />
}

interface Args {
  /** Opened over the summer whiteboard, or from Início. */
  inBoard: boolean
}

const meta = {
  title: 'Painéis/Achar ou executar (⌘K)',
  parameters: { docs: { description: { component: 'The one place to find a board, a note or a card, or to run a command. With nothing typed it shows what was touched last; ">" shows only commands. ↑↓ move, ↵ opens, Esc closes.' } } },
  decorators: [staged(560)],
  args: { inBoard: true },
  render: ({ inBoard }, context) => {
    const shop = shopOf(context)
    return <FinderAlone morgan={shop.morgan} boards={shop.boards} board={inBoard ? shop.summer.board : null} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

const typing = (text: string, ready: (list: HTMLElement) => Promise<void>): Story['play'] => async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.type(canvas.getByRole('textbox', { name: 'Achar ou executar' }), text)
  const list = canvas.getByRole('listbox', { name: 'Resultados' })
  await waitFor(() => ready(list))
}

/** Nothing typed: what was touched last, then three commands. */
export const Recentes: Story = {}

/** From Início there is no "this board" to search first. */
export const ForaDeUmQuadro: Story = { name: 'Fora de um quadro', args: { inBoard: false } }

/** A search marks what matched; notes on this board come first. */
export const Buscando: Story = {
  play: typing('troca', async (list) => { await expect(list.querySelector('mark')).not.toBeNull() }),
}

/** ">" shows only commands. */
export const Comandos: Story = {
  play: typing('>', async (list) => { await expect(within(list).getByRole('group', { name: 'Comandos' })).toBeVisible() }),
}

/** Nothing matched: it says so and offers to create. */
export const NadaEncontrado: Story = {
  name: 'Nada encontrado',
  play: typing('xyzzy', async (list) => { await expect(list.querySelector('.find-nothing')).not.toBeNull() }),
}
