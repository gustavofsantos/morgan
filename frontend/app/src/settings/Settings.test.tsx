import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Board, Command, Export } from '@morgan/protocol'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'
import { exportName } from './machine'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

async function start(seed: Partial<Board>[] = [], client: MemoryClient = createMemoryClient(seed)) {
  render(<App client={client} />)
  await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(seed.length))
  const boards = (await client.request({ cmd: 'listBoards' })) as Board[]
  return { client, boards }
}

const panel = () => screen.getByRole('dialog', { name: 'Configurações' })

/** Answers `settings` as a daemon with a file would. */
function withFile(client: MemoryClient, database: string) {
  const original = client.request.bind(client)
  client.request = (command: Command) =>
    (command.cmd === 'settings' ? Promise.resolve({ database, agents: [] }) : original(command))
  return client
}

describe('Configurações', () => {
  it('opens with ⌘, and closes with Escape or a click outside', async () => {
    await start()
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    expect(await within(panel()).findByText('Nenhum agente escreveu nos seus quadros ainda.')).toBeTruthy()
    expect(within(panel()).getByText(/ficam só na memória/)).toBeTruthy()
    fireEvent.keyDown(panel(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Configurações/ }))
    expect(panel()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fechar as configurações' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens from ⌘K', async () => {
    await start()
    fireEvent.keyDown(globalThis.window, { key: 'k', metaKey: true })
    const box = screen.getByRole('textbox', { name: 'Achar ou executar' })
    fireEvent.change(box, { target: { value: '>config' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByRole('dialog', { name: 'Configurações' })).toBeTruthy()
  })

  it('lists the agents that wrote, with how much and when', async () => {
    const { client, boards } = await start([{ title: 'Plano' }])
    act(() => { client.startWork('Claude', boards[0].id) })
    for (const text of ['Uma', 'Outra']) {
      await client.asAgent('Claude', { cmd: 'createNote', args: { board: boards[0].id, note: { text, x: 0, y: 0 } } })
    }
    fireEvent.keyDown(globalThis.window, { key: ',', ctrlKey: true })
    const agents = await within(panel()).findByRole('region', { name: 'Agentes conectados' })
    expect(within(agents).getByText('Claude')).toBeTruthy()
    expect(within(agents).getByText('2 mudanças · agora')).toBeTruthy()
    fireEvent.click(within(agents).getByRole('button', { name: 'Conectar um agente' }))
    expect(screen.getByRole('dialog', { name: 'Conectar um agente' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Configurações' })).toBeNull()
  })

  it('exports every board to a file and says where it went', async () => {
    const { client, boards } = await start([{ title: 'Plano' }, { title: 'Tarefas', layout: 'taskboard' }])
    await client.request({ cmd: 'createNote', args: { board: boards[0].id, note: { text: 'Ideia', x: 0, y: 0 } } })
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Exportar' }))
    const notice = await screen.findByRole('status')
    await waitFor(() => expect(notice.textContent).toMatch(/^Quadros exportados para ~\/Downloads\/morgan-export-\d{4}-\d\d-\d\d\.json/))
    const [saved] = client.saved
    const data = JSON.parse(saved.text) as Export
    expect(data.format).toBe('morgan')
    expect(data.boards.map((content) => content.board.title).toSorted()).toEqual(['Plano', 'Tarefas'])
    expect(data.boards.flatMap((content) => content.notes.map((note) => note.text))).toEqual(['Ideia'])
  })

  it('keeps the focus on Exportar while it exports, so Esc still closes', async () => {
    const client = createMemoryClient()
    client.saveFile = () => new Promise(() => undefined)
    await start([], client)
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    const button = await within(panel()).findByRole('button', { name: 'Exportar' })
    button.focus()
    fireEvent.click(button)
    const busy = await within(panel()).findByRole('button', { name: 'Exportando…' })
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect((busy as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement).toBe(busy)
    fireEvent.keyDown(busy, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configurações' })).toBeNull())
  })

  it('says when the export could not be saved', async () => {
    const client = createMemoryClient()
    client.saveFile = () => Promise.reject(new Error('disco cheio'))
    await start([], client)
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Exportar' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Não consegui exportar os quadros'))
  })

  it('shows the database file and copies its path', async () => {
    const client = withFile(createMemoryClient(), '/Users/gu/.morgan/morgan.db')
    await start([], client)
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    expect(await within(panel()).findByText('/Users/gu/.morgan/morgan.db')).toBeTruthy()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Copiar o caminho do arquivo' }))
    await waitFor(() => expect(client.copied).toEqual(['/Users/gu/.morgan/morgan.db']))
    expect((await screen.findByRole('status')).textContent).toContain('Caminho copiado')
  })

  it('says when it cannot read the settings', async () => {
    const client = createMemoryClient()
    const original = client.request.bind(client)
    client.request = (command: Command) =>
      (command.cmd === 'settings' ? Promise.reject(new Error('fora do ar')) : original(command))
    await start([], client)
    fireEvent.keyDown(globalThis.window, { key: ',', metaKey: true })
    expect(await within(panel()).findByText('Não consegui ler as configurações do Morgan.')).toBeTruthy()
  })

  it('names the export by the day', () => {
    expect(exportName(new Date(2026, 11, 2, 15).getTime())).toBe('morgan-export-2026-12-02.json')
  })
})

describe('Miniaturas do Início', () => {
  it('draws the notes of a whiteboard and the cards of a taskboard', async () => {
    const client = createMemoryClient([{ title: 'Plano' }, { title: 'Tarefas', layout: 'taskboard' }])
    const boards = (await client.request({ cmd: 'listBoards' })) as Board[]
    const plano = boards.find((board) => board.title === 'Plano')!
    const tarefas = boards.find((board) => board.title === 'Tarefas')!
    for (const x of [0, 300]) await client.request({ cmd: 'createNote', args: { board: plano.id, note: { text: 'n', x, y: 0 } } })
    await client.request({ cmd: 'createNote', args: { board: tarefas.id, note: { text: 'c', x: 0, y: 0 } } })
    render(<App client={client} />)
    const card = (title: string) => screen.getAllByRole('listitem').find((item) => item.textContent?.includes(title))!
    await waitFor(() => expect(card('Plano').querySelectorAll('.thumb rect')).toHaveLength(2))
    expect(card('Plano').textContent).toContain('2 notas')
    expect(card('Tarefas').querySelectorAll('.thumb rect')).toHaveLength(1)
    expect(card('Tarefas').textContent).toContain('1 cartão')
  })
})
