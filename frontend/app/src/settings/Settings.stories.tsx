import { createMemoryClient, Morgan } from '@morgan/client'
import type { MorganClient } from '@morgan/client'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { action } from 'storybook/actions'
import { fn } from 'storybook/test'

import { answering } from '../stories/answering'
import { childOf } from '../stories/harness'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { settingsMachine } from './machine'
import { SettingsPanel } from './Settings'

type Where = 'memory' | 'file' | 'fresh' | 'broken'

/** Where the settings come from: the sample shop in memory, the app over a file, a window no agent wrote to, or a daemon that fails. */
function clientFor(where: Where, shop: MorganClient): MorganClient {
  if (where === 'fresh') return createMemoryClient([{ title: 'Quadro novo' }])
  if (where === 'broken') return answering(shop, 'settings', () => Promise.reject(new Error('sem daemon')))
  if (where === 'file') {
    return answering(shop, 'settings', async () => ({ database: '/Users/gustavo/.morgan/morgan.db', agents: [] }))
  }
  return shop
}

function SettingsAlone({ client }: { client: MorganClient }) {
  const [actor] = useState(() => childOf(settingsMachine, { morgan: new Morgan(client) }, action('app')))
  return <SettingsPanel actor={actor} onConnect={fn()} />
}

const meta = {
  title: 'Painéis/Configurações',
  parameters: { docs: { description: { component: 'Configurações (⌘,): where the boards live, Exportar, and the agents that wrote.' } } },
  decorators: [staged(560)],
  args: { where: 'memory' as Where },
  argTypes: { where: { control: 'inline-radio', options: ['memory', 'file', 'fresh', 'broken'] } },
  render: ({ where }, context) => <SettingsAlone key={where} client={clientFor(where, shopOf(context).sample.client)} />,
} satisfies Meta<{ where: Where }>

export default meta
type Story = StoryObj<typeof meta>

/** In the browser: boards only in memory, and the agent that wrote in the sample shop. */
export const NaMemoria: Story = { name: 'Na memória' }

/** In the app: the database file, with Copiar. */
export const ComArquivo: Story = { name: 'Com arquivo', args: { where: 'file' } }

/** No agent wrote yet. */
export const SemAgentes: Story = { name: 'Sem agentes', args: { where: 'fresh' } }

/** The settings could not be read. */
export const Erro: Story = { args: { where: 'broken' } }
