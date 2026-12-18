import type { MorganClient } from '@morgan/client'
import { createMemoryClient, SAMPLE_AGENT } from '@morgan/client'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { App } from './App'
import { shopOf } from './stories/shop'

/** The app, opened at `board` (Início when null): the address is how the app knows where it is. */
function AppAt({ client, board }: { client: MorganClient; board: string | null }) {
  useState(() => globalThis.history.replaceState(null, '', board == null ? globalThis.location.pathname + globalThis.location.search : `#/board/${board}`))
  return <App client={client} />
}

type Where = 'home' | 'summer' | 'returns' | 'tasks'
interface Args { where: Where; empty: boolean }

const meta = {
  title: 'Telas/App',
  // The whole app over the sample shop: every screen, with the real machines and the in-memory Morgan.
  // Several apps on one page would share the address and the keyboard, so there is no docs page.
  tags: ['!autodocs'],
  args: { where: 'home', empty: false },
  argTypes: {
    where: { control: 'inline-radio', options: ['home', 'summer', 'returns', 'tasks'] },
  },
  render: ({ where, empty }, context) => {
    const shop = shopOf(context)
    const board = where === 'home' ? null : shop.sample[where].id
    return empty ? <AppAt client={createMemoryClient()} board={null} /> : <AppAt client={shop.sample.client} board={board} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

const ready = (canvas: HTMLElement) => within(canvas).findByText('Lançamento da liquidação de verão', { selector: '.card-title span' })

/** Início: the boards, most recent first, with their thumbnails. */
export const Inicio: Story = { name: 'Home', play: async ({ canvasElement }) => { await ready(canvasElement) } }

/** Nothing created yet. */
export const InicioVazio: Story = { name: 'Início vazio', args: { empty: true } }

/** A whiteboard of every colour, with lines and the note an agent wrote. */
export const Whiteboard: Story = {
  args: { where: 'summer' },
  play: async ({ canvasElement }) => { await within(canvasElement).findByText('Confirmar estoque das bermudas') },
}

/** A kanban with cards in every column, and a card sent from a whiteboard. */
export const Taskboard: Story = {
  args: { where: 'tasks' },
  play: async ({ canvasElement }) => { await within(canvasElement).findByText('Definir datas da liquidação') },
}

/** "New board": choosing the kind creates the board. */
export const NovoQuadro: Story = {
  name: 'New board',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await userEvent.click(within(canvasElement).getAllByRole('button', { name: 'New board' })[0])
    await within(canvasElement).findByRole('dialog', { name: 'New board' })
  },
}

/** ⌘K with nothing typed: recent boards, notes and cards, and the commands. */
export const Buscar: Story = {
  name: '⌘K',
  args: { where: 'summer' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Confirmar estoque das bermudas')
    await userEvent.click(canvas.getByRole('button', { name: 'Find or run' }))
    await canvas.findByRole('dialog', { name: 'Find or run' })
  },
}

/** ⌘K with a query: results grouped by where they live, the match marked. */
export const BuscarComTexto: Story = {
  name: '⌘K com busca',
  args: { where: 'summer' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Confirmar estoque das bermudas')
    await userEvent.click(canvas.getByRole('button', { name: 'Find or run' }))
    await userEvent.type(await canvas.findByRole('textbox', { name: 'Find or run' }), 'troca')
    await waitFor(() => expect(canvasElement.querySelector('.find-row mark')).not.toBeNull())
  },
}

/** Configurações (⌘,): where the data is, and the agents that wrote. */
export const Configuracoes: Story = {
  name: 'Settings',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: /Settings/ }))
    await within(canvasElement).findByText(SAMPLE_AGENT)
  },
}

/** Conectar um agente: the command for each MCP client. */
export const ConectarUmAgente: Story = {
  name: 'Connect an agent',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Connect an agent' }))
    await within(canvasElement).findByRole('dialog', { name: 'Connect an agent' })
  },
}

/** An agent is writing on the board: the orange dot and "Agent editing" on its notes. */
export const AgenteEditando: Story = {
  name: 'Agent editing',
  args: { where: 'summer' },
  play: async (context) => {
    const { sample } = shopOf(context)
    const canvas = within(context.canvasElement)
    await canvas.findByText('Confirmar estoque das bermudas')
    sample.client.startWork(SAMPLE_AGENT, sample.summer.id)
    await sample.client.asAgent(SAMPLE_AGENT, { cmd: 'updateNote', args: { note: sample.notes.stock.id, patch: { text: 'Confirmar estoque das bermudas e das saídas de praia' } } })
    await canvas.findByText('Agent editing')
  },
}

/** An agent finished: the banner says what it changed, with Desfazer for all of it. */
export const AgenteTerminou: Story = {
  name: 'Agente terminou',
  args: { where: 'summer' },
  play: async (context) => {
    const { sample } = shopOf(context)
    const canvas = within(context.canvasElement)
    await canvas.findByText('Confirmar estoque das bermudas')
    const work = sample.client.startWork(SAMPLE_AGENT, sample.summer.id)
    await sample.client.asAgent(SAMPLE_AGENT, { cmd: 'updateNote', args: { note: sample.notes.prices.id, patch: { color: 'orange' } } })
    await sample.client.asAgent(SAMPLE_AGENT, { cmd: 'updateNote', args: { note: sample.notes.email.id, patch: { text: 'E-mail para a base na véspera, às 18h' } } })
    sample.client.endWork(work.id)
    await canvas.findByText(`${SAMPLE_AGENT} changed 2 notes`)
  },
}

/** Removing a board leaves "Board removed" with Desfazer for 8 seconds. */
export const QuadroRemovido: Story = {
  name: 'Board removed',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Remove Fluxo de devoluções e trocas' }))
    await within(canvasElement).findByText('Board removed')
  },
}
