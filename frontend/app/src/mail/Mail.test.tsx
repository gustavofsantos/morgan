import type { Agent, AgentInit, CommandTest, ThreadSummary } from '@morgan/protocol'
import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const menu = () => within(screen.getByRole('navigation', { name: 'Menu' }))

async function newAgent(name: string, mailbox: string) {
  fireEvent.click(menu().getByRole('button', { name: 'New agent' }))
  const form = await screen.findByRole('form', { name: 'New agent' })
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: name } })
  fireEvent.change(within(form).getByLabelText('Mailbox'), { target: { value: mailbox } })
  fireEvent.click(within(form).getByRole('button', { name: 'Create' }))
  await screen.findByText(`#${mailbox}`, { selector: '.top-title' })
}

async function start(): Promise<MemoryClient> {
  const client = createMemoryClient()
  render(<App client={client} />)
  await newAgent('Agent A', 'billing-api')
  return client
}

async function startThread(subject: string, body: string) {
  fireEvent.click(screen.getByRole('button', { name: 'New thread' }))
  const form = screen.getByRole('form', { name: 'New thread' })
  fireEvent.change(within(form).getByLabelText('Subject'), { target: { value: subject } })
  const message = within(form).getByLabelText('Message')
  fireEvent.change(message, { target: { value: body } })
  fireEvent.keyDown(message, { key: 'Enter', metaKey: true })
  await screen.findByRole('heading', { name: subject })
}

async function agentAnswers(client: MemoryClient, body: string) {
  const [{ agent, thread }] = client.woken.slice(-1)
  await act(() => client.asAgent('Agent A', { cmd: 'postMessage', args: { agent, thread, subject: null, body } }))
}

describe('mailboxes', () => {
  it('adds an agent and starts a thread that wakes it', async () => {
    const client = await start()
    expect(menu().getByRole('button', { name: /billing-api/ })).toBeTruthy()
    await startThread('Billing DLQ', 'Look at the **queue**')
    expect(client.woken).toHaveLength(1)
    expect(screen.getByText('queue').tagName).toBe('STRONG')
  })

  it('shows what needs you in Inbox, and a reply answers it', async () => {
    const client = await start()
    await startThread('Billing DLQ', 'Look at the queue')
    await agentAnswers(client, 'I opened PR #483.')
    await waitFor(() => expect(menu().getByLabelText('1 need you')).toBeTruthy())
    fireEvent.click(menu().getByRole('button', { name: /Inbox/ }))
    const list = screen.getByRole('region', { name: 'Threads' })
    fireEvent.click(await within(list).findByText('Billing DLQ'))
    expect(await within(list).findByText('Agent A · #billing-api')).toBeTruthy()
    const reply = await screen.findByRole('textbox', { name: 'Reply' })
    fireEvent.change(reply, { target: { value: 'Go ahead' } })
    fireEvent.keyDown(reply, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(menu().queryByLabelText('1 need you')).toBeNull())
    expect(client.woken).toHaveLength(2)
    expect(await screen.findByText('Nothing needs you.')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    expect(within(list).getByRole('group', { name: 'Today' })).toBeTruthy()
  })

  it('forwards a thread with F and resolves it with R', async () => {
    const client = await start()
    await newAgent('Triage', 'dlq-triage')
    fireEvent.click(menu().getByRole('button', { name: /billing-api/ }))
    await startThread('Billing DLQ', 'Look at the queue')
    fireEvent.keyDown(document.body, { key: 'f' })
    const forward = await screen.findByRole('form', { name: 'Forward' })
    fireEvent.change(within(forward).getByLabelText('Note'), { target: { value: 'Other queues too?' } })
    fireEvent.click(within(forward).getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Forwarded to #dlq-triage')).toBeTruthy()
    expect(client.woken).toHaveLength(2)
    fireEvent.keyDown(document.body, { key: 'r' })
    expect(await screen.findByText('No open threads.')).toBeTruthy()
    fireEvent.click(menu().getByRole('button', { name: /dlq-triage/ }))
    fireEvent.click(await screen.findByText('Billing DLQ'))
    expect(await screen.findByText(/Forwarded from #billing-api/)).toBeTruthy()
    expect(within(screen.getByRole('main', { name: 'Billing DLQ' })).getByText('Other queues too?')).toBeTruthy()
  })

  it('changes, refreshes and removes an agent, with Undo', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const form = await screen.findByRole('form', { name: 'Agent A settings' })
    fireEvent.change(within(form).getByLabelText('Model'), { target: { value: 'claude-sonnet-5-5' } })
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Billing agent' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Billing agent · idle/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const again = await screen.findByRole('form', { name: 'Billing agent settings' })
    expect(within(again).getByLabelText('Model')).toHaveProperty('value', 'claude-sonnet-5-5')
    fireEvent.click(within(again).getByRole('button', { name: 'Remove agent' }))
    expect(await screen.findByText('Agent removed')).toBeTruthy()
    expect(menu().queryByRole('button', { name: /billing-api/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await menu().findByRole('button', { name: /billing-api/ })).toBeTruthy()
  })

  it('starts a command from a preset and keeps where the output is read', async () => {
    const client = await start()
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const form = await screen.findByRole('form', { name: 'Agent A settings' })
    expect(within(form).getByRole('button', { name: 'Claude Code' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(form).getByRole('button', { name: 'opencode' }))
    expect(within(form).getByLabelText<HTMLTextAreaElement>('Command').value).toMatch(/^opencode run "\$MORGAN_PROMPT_FULL"/)
    expect(within(form).getByRole('combobox', { name: 'Output' }).textContent).toBe('JSON lines')
    fireEvent.change(within(form).getByLabelText('Answer at'), { target: { value: 'text' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByText(/Agent A · idle/)
    const [agent] = await client.request({ cmd: 'listAgents' }) as Agent[]
    expect(agent?.command).toMatch(/^opencode run/)
    expect(agent?.output).toEqual({ format: 'lines', answer: 'text', session: 'sessionID', failed: 'error' })
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const again = await screen.findByRole('form', { name: 'Agent A settings' })
    expect(within(again).getByRole('button', { name: 'opencode' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('tests the command as the form has it, beside the rest of the screen', async () => {
    const client = await start()
    const asked: AgentInit[] = []
    let answer: (test: CommandTest) => void = () => undefined
    const request = client.request.bind(client)
    client.request = (command) => {
      if (command.cmd !== 'testAgent') return request(command)
      asked.push(command.args.agent)
      return new Promise((resolve) => { answer = resolve })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const form = await screen.findByRole('form', { name: 'Agent A settings' })
    fireEvent.change(within(form).getByLabelText('Command'), { target: { value: 'agent -p "$MORGAN_PROMPT_FULL"' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test command' }))
    expect(await within(form).findByRole('button', { name: 'Testing…' })).toHaveProperty('disabled', true)
    expect(asked[0]?.command).toBe('agent -p "$MORGAN_PROMPT_FULL"')
    expect(asked[0]?.mailbox).toBe('billing-api')
    act(() => answer({
      ok: true, millis: 1234, shell: '/bin/zsh', pathEntries: 14, program: 'agent', found: '/usr/local/bin/agent',
      answer: 'Test ok.', session: 'c-7', failure: '',
    }))
    const result = await within(form).findByRole('status')
    expect(result.textContent).toContain('Test passed in 1.2 s')
    expect(result.textContent).toContain('PATH has 14 folders. agent found at /usr/local/bin/agent.')
    expect(result.textContent).toContain('Answer: Test ok.')
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const again = await screen.findByRole('form', { name: 'Agent A settings' })
    expect(within(again).queryByRole('status')).toBeNull()
  })

  it('says why a test cannot run, and what a failed one saw', async () => {
    const client = await start()
    fireEvent.click(screen.getByRole('button', { name: 'Agent settings' }))
    const form = await screen.findByRole('form', { name: 'Agent A settings' })
    fireEvent.click(within(form).getByRole('button', { name: 'Test command' }))
    expect((await within(form).findByRole('status')).textContent).toContain('Only the daemon runs an agent\'s command')
    const request = client.request.bind(client)
    client.request = (command) => command.cmd === 'testAgent'
      ? Promise.resolve({ ok: false, millis: 80, shell: '/bin/bash', pathEntries: 3, program: 'claude', found: null, answer: null, session: null, failure: 'The run failed (exit code 127).' })
      : request(command)
    fireEvent.click(within(form).getByRole('button', { name: 'Test command' }))
    await within(form).findByText('Test failed after 0.1 s')
    expect(within(form).getByRole('status').textContent).toContain('claude was not found in your login shell.')
    expect(within(form).getByText('The run failed (exit code 127).')).toBeTruthy()
  })

  it('shows a parked request in its thread and the person approves or rejects it', async () => {
    const client = await start()
    const [agent] = await client.request({ cmd: 'listAgents' }) as Agent[]
    fireEvent.click(screen.getByRole('button', { name: 'New thread' }))
    fireEvent.change(await screen.findByLabelText('Subject'), { target: { value: 'SUP-123 · Boleto gerado em dobro' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Cliente pagou duas vezes.' } })
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter', metaKey: true })
    const main = await screen.findByRole('main', { name: 'SUP-123 · Boleto gerado em dobro' })
    const [thread] = await client.request({ cmd: 'listThreads', args: { agent: null } }) as ThreadSummary[]
    const park = (kind: string) => client.asAgent(agent?.name ?? '', {
      cmd: 'parkRequest',
      args: { thread: thread?.thread.id ?? '', kind, target: 'jira:SUP-123', summary: 'Pedir o segundo boleto', payload: { body: 'Pode enviar o número do segundo boleto?' }, ttl: null },
    })
    await act(async () => { await park('jira.comment') })
    const card = await within(main).findByRole('region', { name: 'Request · jira.comment on jira:SUP-123' })
    expect(within(card).getByText('Pode enviar o número do segundo boleto?')).toBeTruthy()
    expect(within(card).getByText(/^Parked · expires in/)).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('Approved: the runner executes it next')).toBeTruthy()
    expect(await within(card).findByText(/^Approved/)).toBeTruthy()

    await act(async () => { await park('jira.transition') })
    const second = await within(main).findByRole('region', { name: 'Request · jira.transition on jira:SUP-123' })
    fireEvent.click(within(second).getByRole('button', { name: 'Reject…' }))
    fireEvent.click(within(second).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(second).getByRole('button', { name: 'Reject…' }))
    fireEvent.change(within(second).getByLabelText('Why not'), { target: { value: 'Não mude o status ainda' } })
    fireEvent.click(within(second).getByRole('button', { name: 'Reject' }))
    expect(await within(main).findByText(/Não mude o status ainda/, { selector: 'p' })).toBeTruthy()
  })
})
