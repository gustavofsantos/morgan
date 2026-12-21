import type { MemoryClient } from '@morgan/client'
import { createMemoryClient, Morgan } from '@morgan/client'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '../App'

/** Two agents, a thread that waits on you, one you answered and one resolved. */
async function seeded(): Promise<MemoryClient> {
  const client = createMemoryClient()
  const { mail } = new Morgan(client)
  const { value: billing } = await mail.createAgent({ name: 'Agent A', mailbox: 'billing-api' })
  await mail.createAgent({ name: 'Triage', mailbox: 'dlq-triage' })
  const say = (thread: string, body: string) => client.asAgent('Agent A', { cmd: 'postMessage', args: { agent: billing.id, thread, subject: null, body } })
  const { value: dlq } = await mail.startThread(billing.id, 'Billing DLQ: 512 messages waiting', 'Look at the queue, please.')
  await say(dlq.threadId, 'I opened PR #483 with the fix in `InvoiceMapper` and the tests pass.\n\nI can reprocess the queue as soon as you approve.')
  const { value: ci } = await mail.startThread(billing.id, 'CI failure: PR #482', 'Why did it fail?')
  await say(ci.threadId, 'The integration test failed; the PR could not be merged.')
  await mail.reply(billing.id, ci.threadId, 'Thanks, I will look.')
  const { value: old } = await mail.startThread(billing.id, 'Billing DLQ: resolved', 'Done?')
  await say(old.threadId, 'Fixed with a small mapper change.')
  const thread = (await mail.listThreads()).find((one) => one.thread.subject === 'Billing DLQ: resolved')?.thread.id ?? ''
  await mail.resolve(thread, true)
  return client
}

/** The support factory's triage mailbox, with a Jira comment parked for the person's approval. */
async function factory(): Promise<MemoryClient> {
  const client = createMemoryClient()
  const { mail } = new Morgan(client)
  const { value: triage } = await mail.createAgent({ name: 'Triage agent', mailbox: 'sup-triage' })
  const { value: ticket } = await mail.startThread(triage.id, 'SUP-123 · Boleto gerado em dobro', 'Cliente diz que pagou um boleto e recebeu outro igual no dia seguinte. Contrato 88412.')
  await client.asAgent('Triage agent', {
    cmd: 'parkRequest',
    args: {
      thread: ticket.threadId, kind: 'jira.comment', target: 'jira:SUP-123', summary: 'Pedir o número do segundo boleto', ttl: null,
      payload: { body: 'Olá! Identificamos uma cobrança em duplicidade no contrato 88412. Pode nos enviar o número do segundo boleto?' },
    },
  })
  await client.asAgent('Triage agent', {
    cmd: 'postMessage',
    args: { agent: triage.id, thread: ticket.threadId, subject: null, body: 'O job de cobrança rodou duas vezes às 03:00. Quero pedir o ID do segundo boleto ao cliente.' },
  })
  return client
}

/** The seeded mailboxes, with a shell that answers the command's Test as a working `agent` CLI would. */
async function tested(): Promise<MemoryClient> {
  const client = await seeded()
  const request = client.request.bind(client)
  client.request = (command) => command.cmd === 'testAgent'
    ? Promise.resolve({
      ok: true, millis: 2380, shell: '/bin/zsh', pathEntries: 14, program: 'agent', found: '/Users/you/.local/bin/agent',
      answer: 'Test ok.', session: 'c3f9a1', failure: '',
    })
    : request(command)
  return client
}

const meta = {
  title: 'Telas/Mailbox',
  // The whole app on the in-memory Morgan, opened on Inbox.
  tags: ['!autodocs'],
  loaders: [async () => ({ client: await seeded() })],
  render: (_args, { loaded }) => <App client={loaded.client as MemoryClient} />,
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

/** Inbox (2.1): what needs you, and the thread open on the right. */
export const Inbox: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /Inbox/ }))
    await userEvent.click(await canvas.findByText('Billing DLQ: 512 messages waiting', { selector: '.mail-subject' }))
    await expect(await canvas.findByRole('heading', { name: 'Billing DLQ: 512 messages waiting' })).toBeVisible()
  },
}

/** A mailbox (4.1): its open threads, and Forward under the thread (3.1). */
export const Mailbox: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /billing-api/ }))
    await userEvent.click(await canvas.findByText('CI failure: PR #482', { selector: '.mail-subject' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Forward (F)' }))
    await expect(await canvas.findByRole('form', { name: 'Forward' })).toBeVisible()
  },
}

/** An agent's settings (4.2). */
export const AgentSettings: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /billing-api/ }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Agent settings' }))
    await expect(await canvas.findByRole('form', { name: 'Agent A settings' })).toBeVisible()
  },
}

/** The agent's process (9.5): a command for any CLI, from a preset, run in the login shell, and its Test. */
export const AgentCommand: Story = {
  loaders: [async () => ({ client: await tested() })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /billing-api/ }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Agent settings' }))
    await userEvent.click(await canvas.findByText('Advanced: process command and session'))
    await userEvent.click(await canvas.findByRole('button', { name: 'Cursor CLI' }))
    const command = await canvas.findByRole<HTMLTextAreaElement>('textbox', { name: 'Command' })
    await expect(command.value.startsWith('agent -p')).toBe(true)
    await userEvent.click(await canvas.findByRole('button', { name: 'Test command' }))
    await expect(await canvas.findByText('Test passed in 2.4 s')).toBeVisible()
  },
}

/** An approval request in its thread (9.4): the exact comment, its hash, Reject and Approve. */
export const ApprovalRequest: Story = {
  loaders: [async () => ({ client: await factory() })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /Inbox/ }))
    await userEvent.click(await canvas.findByText('SUP-123 · Boleto gerado em dobro', { selector: '.mail-subject' }))
    await expect(await canvas.findByRole('region', { name: 'Request · jira.comment on jira:SUP-123' })).toBeVisible()
  },
}
