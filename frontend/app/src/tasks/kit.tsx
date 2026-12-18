import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Board, BoardContent } from '@morgan/protocol'
import { fireEvent, render, screen, within } from '@testing-library/react'

import { App } from '../App'

export const column = (name: string) => screen.getByRole('region', { name })
export const titles = (name: string) => within(column(name)).queryAllByRole('button').filter((button) => button.classList.contains('task'))
  .map((button) => button.querySelector('b')?.textContent)

export async function boards(client: MemoryClient) {
  return (await client.request({ cmd: 'listBoards' })) as Board[]
}

export async function content(client: MemoryClient, id: string) {
  return (await client.request({ cmd: 'openBoard', args: { board: id } })) as BoardContent
}

export async function card(client: MemoryClient, { board, text, column }: { board: string; text: string; column?: string }) {
  await client.request({ cmd: 'createNote', args: { board, note: { text, x: 0, y: 0, column } } })
}

/** Opens a taskboard named Tarefas, with whatever the seed puts on it. */
export async function open(seed: (client: MemoryClient, board: Board) => Promise<void> = async () => {}) {
  const client = createMemoryClient([{ title: 'Tarefas', layout: 'taskboard' }, { title: 'Ideias' }])
  const tasks = (await boards(client)).find((board) => board.title === 'Tarefas')!
  await seed(client, tasks)
  const sent: string[] = []
  const request = client.request.bind(client)
  client.request = (command) => {
    sent.push(command.cmd)
    return request(command)
  }
  render(<App client={client} />)
  fireEvent.click(await screen.findByText('Tarefas', { selector: '.card-title .grow' }))
  await screen.findByRole('region', { name: 'Maybe' })
  return { client, tasks, sent }
}

