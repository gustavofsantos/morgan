import type { Morgan } from '@morgan/client'
import type { BoardContent } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { action } from 'storybook/actions'
import { expect, userEvent, within } from 'storybook/test'

import { childOf } from '../stories/harness'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { taskboardMachine } from './machine'
import { Taskboard } from './Taskboard'

/** The taskboard machine with its content, under a stand-in for the app that logs what it asks. */
function TaskboardAlone({ morgan, content, sidebar }: { morgan: Morgan; content: BoardContent; sidebar: boolean }) {
  const [actor] = useState(() => {
    const child = childOf(taskboardMachine, { morgan, boardId: content.board.id }, action('app'))
    child.send({ type: 'content', content })
    return child
  })
  return <Taskboard actor={actor} sidebar={sidebar} onCopy={action('copy')} />
}

interface Args {
  empty: boolean
  /** The menu is open, so the columns start after it. */
  sidebar: boolean
}

const meta = {
  title: 'Kanban/Kanban',
  parameters: {
    docs: {
      description: {
        component: 'The taskboard, as Linear draws one, with its real machine over the sample shop: the statuses as columns of compact tasks '
          + '(key, title, priority, who has it and where its agent stands), the list, Display, the task page and the keys. What it asks of the app shows in Actions.',
      },
    },
  },
  decorators: [staged(640)],
  args: { empty: false, sidebar: false },
  render: ({ empty, sidebar }, context) => {
    const shop = shopOf(context)
    const content = empty ? { ...shop.tasks, tasks: [] } : shop.tasks
    return <TaskboardAlone key={String(empty)} morgan={shop.morgan} content={content} sidebar={sidebar} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Tasks in every status; three are with agents: queued, waiting on you, and ready for review. */
export const Board: Story = {}

/** Nothing yet. */
export const Empty: Story = { args: { empty: true } }

/** With the menu open, the columns start after it. */
export const WithMenu: Story = { name: 'With menu', args: { sidebar: true } }

/** The same tasks as a list, grouped by status (⌘B). */
export const List: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'Show as list' }))
    await expect(within(canvasElement.ownerDocument.body).getAllByRole('region').length).toBeGreaterThan(3)
  },
}

/** New task (C) opens the composer at the top of Backlog. */
export const NewTask: Story = {
  name: 'New task',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'New task' }))
    await within(canvasElement.ownerDocument.body).findByLabelText('Task title')
  },
}

/** A task with an agent: its page shows the agent's thread under the description, and the properties on the right. */
export const TaskPage: Story = {
  name: 'Task page',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByText('Texto das páginas de produto'))
    await within(canvasElement.ownerDocument.body).findByRole('region', { name: 'Textos\'s thread' })
  },
}

/** S on a task: the status menu, with a filter and a digit for each status. */
export const StatusMenu: Story = {
  name: 'Status menu',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByText('Definir datas da liquidação'))
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: /^Status/ }))
    await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Change status' })
  },
}

/** A task given to an agent waits with Undo before it goes to the agent's mailbox. */
export const Assigning: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByText('Definir datas da liquidação'))
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: /^Assignee/ }))
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByText(/^Textos ·/))
    await within(canvasElement.ownerDocument.body).findByRole('status')
  },
}

/** Display: Board or List, the list's grouping and the ordering. */
export const Display: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'Display' }))
    await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Display' })
  },
}

/** The statuses by category, and the key prefix. */
export const Statuses: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'Display' }))
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'Statuses and key prefix…' }))
    await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Statuses' })
  },
}
