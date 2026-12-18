import type { MemoryClient } from '@morgan/client'
import { createMemoryClient, Morgan } from '@morgan/client'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '../App'

/** Three projects that share a repository, an agent and boards. */
async function seeded(): Promise<MemoryClient> {
  const client = createMemoryClient()
  const morgan = new Morgan(client)
  const { value: billing } = await morgan.mail.createAgent({ name: 'Agent A', mailbox: 'billing-api', repositories: ['/code/billing-api', '/code/billing-legacy'] })
  const { value: notify } = await morgan.mail.createAgent({ name: 'Agent B', mailbox: 'notifications-svc', repositories: ['/code/notifications-svc'] })
  const { value: returns } = await morgan.createBoard('Returns and exchanges flow', 'whiteboard')
  const { value: invoices } = await morgan.createBoard('Invoice lifecycle', 'whiteboard')
  const { value: backlog } = await morgan.createBoard('Billing backlog', 'taskboard')
  const project = async (name: string, description: string, links: { repositories: string[]; agents: string[]; items: string[] }) => {
    const { value } = await morgan.projects.create({ name, description })
    await morgan.projects.update(value.id, links)
  }
  await project('Billing', 'Invoicing and charging systems.', {
    repositories: ['/code/billing-api', '/code/notifications-svc', '/code/billing-legacy'],
    agents: [billing.id, notify.id],
    items: [returns.address, invoices.address, backlog.address],
  })
  await project('Checkout', 'The cart and the payment page.', { repositories: ['/code/checkout-web'], agents: [notify.id], items: [returns.address] })
  await project('Platform', 'Shared services.', { repositories: ['/code/billing-api'], agents: [], items: [backlog.address] })
  return client
}

const meta = {
  title: 'Telas/Projects',
  // The whole app on the in-memory Morgan, opened on Projects.
  tags: ['!autodocs'],
  loaders: [async () => ({ client: await seeded() })],
  render: (_args, { loaded }) => <App client={loaded.client as MemoryClient} />,
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

/** Projects (5.1): the list, and Billing with its repositories, agents and linked items. */
export const Projects: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Projects' }))
    await expect(await canvas.findByRole('heading', { name: 'Billing' })).toBeVisible()
    await expect(await canvas.findByText('/code/billing-api · also in Platform')).toBeVisible()
  },
}

/** Linking one more repository. */
export const LinkRepository: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Projects' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Link repository' }))
    await expect(await canvas.findByLabelText('Repository folder')).toBeVisible()
  },
}
