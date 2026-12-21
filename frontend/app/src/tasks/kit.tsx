import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Agent, Board, BoardContent, Task, TaskInit } from '@morgan/protocol'
import { fireEvent, render, screen, within } from '@testing-library/react'

import { App } from '../App'

export const column = (name: string) => screen.getByRole('region', { name })
/** The titles of the tasks in a column, top first. */
export const titles = (name: string) => within(column(name)).queryAllByRole('button').filter((button) => button.classList.contains('task'))
  .map((button) => button.querySelector('.task-title')?.textContent)

export async function boards(client: MemoryClient) {
  return (await client.request({ cmd: 'listBoards' })) as Board[]
}

export async function content(client: MemoryClient, id: string) {
  return (await client.request({ cmd: 'openBoard', args: { board: id } })) as BoardContent
}

export async function task(client: MemoryClient, board: string, init: TaskInit) {
  return ((await client.request({ cmd: 'createTask', args: { board, task: init } })) as { value: Task }).value
}

export async function agent(client: MemoryClient, name: string, mailbox: string) {
  return ((await client.request({ cmd: 'createAgent', args: { agent: { name, mailbox } } })) as { value: Agent }).value
}

/** Opens a taskboard named Tarefas, with whatever the seed puts on it. */
export async function open(seed: (client: MemoryClient, board: Board) => Promise<void> = async () => {}) {
  const client = createMemoryClient([{ title: 'Tarefas', layout: 'taskboard' }, { title: 'Ideias' }])
  const tasks = (await boards(client)).find((board) => board.title === 'Tarefas')!
  await seed(client, tasks)
  render(<App client={client} />)
  fireEvent.click(await screen.findByText('Tarefas', { selector: '.card-title .grow' }))
  await screen.findByRole('region', { name: 'Backlog' })
  return { client, tasks }
}

/** A key pressed on the page, as the board hears it. */
export const press = (key: string, more: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(document.body, { key, ...more })
