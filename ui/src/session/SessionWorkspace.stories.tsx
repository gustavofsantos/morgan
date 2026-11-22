import type { Meta, StoryObj } from '@storybook/react-vite'
import { createRef } from 'react'
import { createActor } from 'xstate'
import { composerMachine } from './composer'
import type { SessionEvent, SessionSubscribe } from './sessionCore'
import { sessionStreamMachine } from './sessionStream'
import { SessionWorkspace } from './SessionWorkspace'

const prompt = (text: string) => ({ text, attachments: [] })
const reply = (text: string, item_id = 'a1') => ({ Assistant: { Text: { text, item_id } } })

/** A stream that plays `events` once, in order, like the core's replay of a stored session. */
const replaying = (events: SessionEvent[]): SessionSubscribe => (_id, onEvent) => {
  queueMicrotask(() => events.forEach(onEvent))
  return () => {}
}

/** The workspace is driven by two machines; a story builds them with a scripted stream. */
function workspace(events: SessionEvent[]) {
  const stream = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe: replaying(events) } }).start()
  const composer = createActor(composerMachine, { input: { sessionId: 's1', send: () => Promise.resolve(null), stop: () => Promise.resolve(null) } }).start()
  return { stream, composer }
}

const meta = {
  title: 'Session/SessionWorkspace',
  component: SessionWorkspace,
  parameters: { docs: { description: { component: 'The expanded agent session: transcript above a pinned composer. It draws what the run stream and composer machines hold.' } } },
  args: { title: 'Claude', onCollapse: () => undefined, orbRef: createRef<HTMLElement>() },
  render: (args, { loaded }) => <SessionWorkspace {...args} {...(loaded as ReturnType<typeof workspace>)} />,
} satisfies Meta<typeof SessionWorkspace>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as ReturnType<typeof workspace>

export const Empty: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }])],
}

/** A finished run with a tool call. */
export const Conversation: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Summarise the launch checklist on this board.') },
      { Assistant: { ToolCall: { id: 'call-1', name: 'doc.read', arguments: { doc: 'Launch checklist' } } } },
      { ToolResult: { call_id: 'call-1', outcome: { Success: 'ok' } } },
      reply('Three items are still open: the free shipping banner, stock checks for the 12 sale SKUs and whether the warehouse can pack gift notes.'),
    ],
  }])],
}

/** Mid-run: a partial answer is streaming and a follow-up waits in the queue. */
export const Running: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'running', queued: [prompt('Then draft the returns FAQ.')],
    items: [{ User: prompt('Compare the old and new checkout flows.') }],
    partial: [{ item_id: 'a1', text: 'The new flow drops the account wall, so guests reach the shipping step a screen earlier, while the old' }],
  }])],
}

/** The app closed while the run was active: nothing resumes by itself. */
export const Interrupted: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'interrupted', items: [{ User: prompt('Rewrite the product descriptions for the sale.') }, reply('Starting with the kitchen category…')], partial: [], queued: [] }])],
}

export const UsageLimit: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'idle', items: [{ User: prompt('Go on.') }], partial: [], queued: [] },
    { type: 'error', kind: 'usage_limit', message: 'You have reached your usage limit.' },
  ])],
}

export const ConnectionLost: Story = {
  args: unused,
  loaders: [() => {
    const stream = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe: (_id, _onEvent, onClose) => { queueMicrotask(() => onClose(new Error('lost'))); return () => {} } } }).start()
    return { ...workspace([]), stream }
  }],
}
