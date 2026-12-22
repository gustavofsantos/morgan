import type { Signal } from './index'
import { describe, expect, it } from 'vitest'

import { DEFAULT_COMMAND, Morgan, MorganError, createMemoryClient } from './index'

async function setup() {
  const client = createMemoryClient()
  const morgan = new Morgan(client)
  const { value: agent } = await morgan.mail.createAgent({ name: 'Agent A', mailbox: '#billing-api', repositories: ['/src/billing', ' '] })
  return { client, morgan, agent }
}

describe('mailboxes in memory', () => {
  it('keeps agents with unique mailboxes that only the person manages', async () => {
    const { client, morgan, agent } = await setup()
    expect(agent.mailbox).toBe('billing-api')
    expect(agent.command).toBe(DEFAULT_COMMAND)
    expect(agent.repositories).toEqual(['/src/billing'])
    await expect(morgan.mail.createAgent({ name: 'B', mailbox: 'billing-api' })).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.mail.createAgent({ name: 'B', mailbox: 'No Caps' })).rejects.toThrow('lowercase')
    await expect(morgan.mail.createAgent({ name: ' ', mailbox: 'ok' })).rejects.toThrow('name')
    await expect(client.asAgent('Claude', { cmd: 'removeAgent', args: { agent: agent.id } })).rejects.toThrow('only the person')
    const { value: changed } = await morgan.mail.updateAgent(agent.id, { name: 'Agent B', model: 'claude-sonnet-5-5', session: null })
    expect(changed).toMatchObject({ name: 'Agent B', model: 'claude-sonnet-5-5', session: null })
    const removed = await morgan.mail.removeAgent('#billing-api')
    expect(await morgan.mail.listAgents()).toEqual([])
    await morgan.undo(removed.change.id)
    expect((await morgan.mail.listAgents()).map((a) => a.name)).toEqual(['Agent B'])
  })

  it('wakes the agent for messages it did not write and tells who needs the person', async () => {
    const { client, morgan, agent } = await setup()
    const signals: Signal[] = []
    client.subscribe((signal) => signals.push(signal))
    const { value: first } = await morgan.mail.startThread('billing-api', 'Refunds', 'Check the refund')
    expect(client.woken).toEqual([{ agent: agent.id, thread: first.threadId }])
    expect(signals[0]).toMatchObject({ kind: 'event', event: { boards: [], mailboxes: [agent.id] } })
    expect((await morgan.mail.listThreads())[0].needsYou).toBe(false)
    await client.asAgent('Agent A', { cmd: 'postMessage', args: { agent: agent.id, thread: first.threadId, subject: null, body: 'Done.' } })
    expect(client.woken).toHaveLength(1)
    const [summary] = await morgan.mail.listThreads(agent.id)
    expect(summary).toMatchObject({ count: 2, needsYou: true, mailbox: 'billing-api' })
    await morgan.mail.resolve(first.threadId, true)
    expect((await morgan.mail.listThreads())[0].needsYou).toBe(false)
    await morgan.mail.reply(agent.id, first.threadId, 'One more thing')
    expect((await morgan.mail.openThread(first.threadId)).thread.resolvedAt).toBeNull()
    await expect(morgan.mail.startThread(agent.id, ' ', 'Hi')).rejects.toThrow('subject')
    await expect(morgan.mail.reply(agent.id, first.threadId, '')).rejects.toThrow('A message has')
    await expect(morgan.mail.openThread('nope')).rejects.toThrow('does not exist')
  })

  it('forwards a thread with its messages and the note', async () => {
    const { client, morgan } = await setup()
    const { value: b } = await morgan.mail.createAgent({ name: 'Agent B', mailbox: 'payments' })
    const { value: first } = await morgan.mail.startThread('billing-api', 'Refunds', 'The refund fails')
    const { value: forwarded } = await morgan.mail.forward(first.threadId, '#payments', '  ')
    expect(client.woken.at(-1)).toEqual({ agent: b.id, thread: forwarded.id })
    const opened = await morgan.mail.openThread(forwarded.id)
    expect(opened.messages[0].body).toBe('Forwarded.')
    expect(opened.forwarded?.messages[0].body).toBe('The refund fails')
    await expect(morgan.mail.reply(b.id, first.threadId, 'x')).rejects.toThrow('does not belong to mailbox')
  })
})
