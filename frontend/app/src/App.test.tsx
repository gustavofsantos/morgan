import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Board } from '@morgan/protocol'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from './App'
import { TOAST_MS } from './machine'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  globalThis.history.replaceState(null, '', '/')
})

function cards() {
  return screen.queryAllByRole('listitem').map((item) => item.querySelector('.card-title')?.textContent)
}

async function start(seed: Partial<Board>[] = []) {
  const client = createMemoryClient(seed)
  render(<App client={client} />)
  await waitFor(() => expect(screen.queryByText('Carregando')).toBeNull())
  return client
}

describe('Início', () => {
  it('lists boards, most recent first', async () => {
    await start([{ title: 'Antigo' }, { title: 'Novo' }])
    await waitFor(() => expect(cards()).toEqual(['Novo', 'Antigo']))
    expect(screen.getAllByText(/Whiteboard ·/)).toHaveLength(2)
  })

  it('says what to do when there is nothing', async () => {
    await start()
    expect(await screen.findByText('Nenhum quadro ainda')).toBeTruthy()
  })

  it('creates a board on choosing its kind and asks for the name', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: '+ Novo quadro' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Taskboard'))
    const input = await screen.findByLabelText('Nome do quadro')
    fireEvent.change(input, { target: { value: 'Tarefas' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toHaveProperty('textContent', 'Tarefas')
    fireEvent.click(screen.getByRole('button', { name: 'Início' }))
    await waitFor(() => expect(cards()).toEqual(['Tarefas']))
    expect(screen.getByText(/Taskboard ·/)).toBeTruthy()
  })

  it('closes the chooser with Escape or a click outside', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: '+ Novo quadro' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Novo quadro' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('removes a board and brings it back with Desfazer', async () => {
    await start([{ title: 'Plano' }])
    await waitFor(() => expect(cards()).toEqual(['Plano']))
    fireEvent.click(screen.getByRole('button', { name: 'Remover Plano' }))
    expect(await screen.findByText('Quadro removido')).toBeTruthy()
    expect(cards()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(cards()).toEqual(['Plano']))
    expect(screen.queryByText('Quadro removido')).toBeNull()
  })

  it('takes Desfazer away after 8 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start([{ title: 'Plano' }])
    await waitFor(() => expect(cards()).toEqual(['Plano']))
    fireEvent.click(screen.getByRole('button', { name: 'Remover Plano' }))
    await screen.findByText('Quadro removido')
    act(() => { vi.advanceTimersByTime(TOAST_MS + 10) })
    expect(screen.queryByText('Quadro removido')).toBeNull()
  })

  it('shows what an agent does without a reload', async () => {
    const client = await start()
    await client.asAgent('Claude', { cmd: 'createBoard', args: { title: 'Do agente', layout: 'whiteboard' } })
    await waitFor(() => expect(cards()).toEqual(['Do agente']))
  })

  it('folds the menu away and back', async () => {
    await start([{ title: 'Plano' }])
    expect(screen.getByRole('navigation', { name: 'Menu' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar ou esconder o menu' }))
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull()
  })
})

describe('Quadro', () => {
  it('opens from a card, copies its address and goes back', async () => {
    const client = await start([{ title: 'Plano' }])
    await waitFor(() => expect(cards()).toEqual(['Plano']))
    fireEvent.click(screen.getByText('Plano', { selector: '.card-title .grow' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar endereço' }))
    expect(await screen.findByText('Endereço copiado')).toBeTruthy()
    expect(client.copied[0]).toMatch(/^morgan:\/\/board\//)
    fireEvent.click(screen.getByRole('button', { name: 'Início' }))
    expect(await screen.findByRole('list')).toBeTruthy()
  })

  it('renames, and Escape keeps the old name', async () => {
    await start([{ title: 'Plano' }])
    fireEvent.click(await screen.findByRole('button', { name: 'Plano' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Renomear o quadro' }))
    const input = screen.getByLabelText('Nome do quadro')
    fireEvent.change(input, { target: { value: 'Outro' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toHaveProperty('textContent', 'Plano')
  })

  it('opens a morgan:// address from the system', async () => {
    const client = await start([{ title: 'Plano' }])
    await waitFor(() => expect(cards()).toEqual(['Plano']))
    const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
    act(() => client.open('morgan://note/whatever'))
    expect(screen.queryByRole('button', { name: 'Renomear o quadro' })).toBeNull()
    act(() => client.open(board.address))
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toHaveProperty('textContent', 'Plano')
  })

  it('goes home when its board is removed elsewhere', async () => {
    const client = await start([{ title: 'Plano' }])
    fireEvent.click(await screen.findByRole('button', { name: 'Plano' }))
    await screen.findByRole('button', { name: 'Renomear o quadro' })
    const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
    await client.asAgent('Claude', { cmd: 'archiveBoard', args: { board: board.id } })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Renomear o quadro' })).toBeNull())
    expect(await screen.findByText('Nenhum quadro ainda')).toBeTruthy()
  })

  it('reloads after a lost connection', async () => {
    const client = await start([{ title: 'Plano' }])
    fireEvent.click(await screen.findByRole('button', { name: 'Plano' }))
    await screen.findByRole('button', { name: 'Renomear o quadro' })
    act(() => client.reconnect())
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toBeTruthy()
  })
})

describe('falhas', () => {
  it('says so when Morgan cannot be reached', async () => {
    const client = createMemoryClient()
    client.request = () => Promise.reject(new Error('fora do ar'))
    render(<App client={client} />)
    expect(await screen.findByText('Não consegui falar com o Morgan')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '+ Novo quadro' }))
    fireEvent.click(screen.getByText('Whiteboard', { selector: '.kind-name' }))
    expect(await screen.findByText('Não consegui criar o quadro')).toBeTruthy()
  })
})

describe('Agentes', () => {
  async function agentOn(title: string) {
    const client = await start([{ title }])
    const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
    return { client, board }
  }

  const write = (client: MemoryClient, board: Board, text: string) =>
    client.asAgent('Claude', { cmd: 'createNote', args: { board: board.id, note: { text, x: 20, y: 20 } } })

  it('marks what an agent writes, then offers to undo the whole work', async () => {
    const { client, board } = await agentOn('Plano')
    fireEvent.click(await screen.findByRole('button', { name: 'Plano' }))
    await screen.findByRole('button', { name: 'Renomear o quadro' })
    let work = { id: '' }
    act(() => { work = client.startWork('Claude', board.id) })
    await write(client, board, 'Primeira')
    await write(client, board, 'Segunda')
    await waitFor(() => expect(screen.getAllByText('Agente editando')).toHaveLength(2))
    expect(screen.getAllByRole('img', { name: 'Um agente está escrevendo' }).length).toBeGreaterThan(0)
    act(() => client.endWork(work.id))
    const banner = await screen.findByRole('status')
    expect(banner.textContent).toContain('Claude alterou 2 notas')
    expect(screen.queryByText('Agente editando')).toBeNull()
    fireEvent.click(within(banner).getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(screen.queryByText('Primeira')).toBeNull())
    expect(screen.queryByText('Segunda')).toBeNull()
  })

  it('shows on Início which boards an agent is writing on', async () => {
    const { client, board } = await agentOn('Plano')
    act(() => { client.startWork('Claude', board.id) })
    await waitFor(() => expect(within(screen.getByRole('main')).getByRole('img', { name: 'Um agente está escrevendo' })).toBeTruthy())
  })

  it('knows works that started before the app opened, and forgets the ones that ended while away', async () => {
    const client = createMemoryClient([{ title: 'Plano' }])
    const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
    const work = client.startWork('Claude', board.id)
    render(<App client={client} />)
    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Um agente está escrevendo' }).length).toBeGreaterThan(0))
    client.endWork(work.id)
    act(() => client.reconnect())
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Um agente está escrevendo' })).toBeNull())
  })

  it('says nothing when a work changed nothing', async () => {
    const { client, board } = await agentOn('Plano')
    act(() => client.endWork(client.startWork('Claude', board.id).id))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('gives the command to connect an agent', async () => {
    const client = await start()
    fireEvent.click(screen.getByRole('button', { name: 'Conectar um agente' }))
    const dialog = screen.getByRole('dialog', { name: 'Conectar um agente' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copiar o comando do Claude Code' }))
    await waitFor(() => expect(client.copied).toEqual(['claude mcp add morgan -- morgan mcp']))
    expect((await screen.findByRole('status')).textContent).toContain('Comando copiado')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Conectar um agente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('⌘K', () => {
  const finder = () => screen.getByRole('dialog', { name: 'Achar ou executar' })
  const input = () => within(finder()).getByRole('textbox', { name: 'Achar ou executar' })
  const press = (key: string) => fireEvent.keyDown(input(), { key })
  const options = () => within(finder()).queryAllByRole('option').map((option) => option.querySelector('.find-title')?.textContent)

  async function seeded() {
    const client = await start([{ title: 'Lançamento' }, { title: 'Retro' }])
    const boards = (await client.request({ cmd: 'listBoards' })) as Board[]
    const launch = boards.find((board) => board.title === 'Lançamento')!
    const retro = boards.find((board) => board.title === 'Retro')!
    await client.request({ cmd: 'createNote', args: { board: launch.id, note: { text: 'Política de devoluções\nPrazo de 30 dias', x: 2000, y: 1500 } } })
    await client.request({ cmd: 'createNote', args: { board: retro.id, note: { text: 'Comparar devoluções', x: 0, y: 0 } } })
    await waitFor(() => expect(cards()).toHaveLength(2))
    return { client, launch, retro }
  }

  it('opens with ⌘K, shows recent boards and commands, and closes with Esc', async () => {
    await seeded()
    fireEvent.keyDown(globalThis.window, { key: 'k', metaKey: true })
    // Notes and boards together, what was touched last first.
    await waitFor(() => expect(options()).toEqual(['Comparar devoluções', 'Política de devoluções', 'Retro', 'Lançamento', 'Novo quadro', 'Configurações']))
    press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /Achar ou executar/ })[0])
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(globalThis.window, { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers the boards alone, and still searches, when the daemon has no recents', async () => {
    const { client } = await seeded()
    const request = client.request.bind(client)
    client.request = (command) => (command.cmd === 'recents' ? Promise.reject(new Error('desconhecido')) : request(command))
    fireEvent.keyDown(globalThis.window, { key: 'k', metaKey: true })
    await act(() => Promise.resolve())
    expect(options()).toEqual(['Retro', 'Lançamento', 'Novo quadro', 'Configurações'])
    fireEvent.change(input(), { target: { value: 'devol' } })
    await waitFor(() => expect(options()).toHaveLength(2))
    press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('finds a note in another board and takes the camera to it', async () => {
    const { launch } = await seeded()
    fireEvent.click(screen.getAllByRole('button', { name: 'Achar ou executar' })[0])
    fireEvent.change(input(), { target: { value: 'devol' } })
    await waitFor(() => expect(options()).toEqual(['Comparar devoluções', 'Política de devoluções · Prazo de 30 dias']))
    expect(within(finder()).getAllByText('devol', { selector: 'mark' })).toHaveLength(2)
    press('ArrowUp')
    expect(within(finder()).getAllByRole('option', { selected: true })[0].textContent).toContain('Política')
    press('Enter')
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toHaveProperty('textContent', 'Lançamento')
    await waitFor(() => expect(document.querySelector('.note.pulse.selected')?.textContent).toContain('Política'))
    expect(globalThis.location.hash).toMatch(new RegExp(`^#/board/${launch.id}/note/`))
  })

  it('goes back with Voltar to where it was', async () => {
    await seeded()
    fireEvent.click(await screen.findByRole('button', { name: 'Retro' }))
    await screen.findByRole('button', { name: 'Renomear o quadro' })
    fireEvent.click(screen.getByRole('button', { name: 'Início' }))
    await screen.findAllByText(/Whiteboard ·/)
    act(() => {
      globalThis.history.back()
    })
    expect(await screen.findByRole('button', { name: 'Renomear o quadro' })).toHaveProperty('textContent', 'Retro')
    act(() => {
      globalThis.history.back()
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Renomear o quadro' })).toBeNull())
  })

  it('offers a note with the text when nothing matches on a whiteboard', async () => {
    await seeded()
    fireEvent.click(await screen.findByRole('button', { name: 'Retro' }))
    await screen.findByRole('button', { name: 'Renomear o quadro' })
    fireEvent.keyDown(globalThis.window, { key: 'k', metaKey: true })
    fireEvent.change(input(), { target: { value: 'xyzzy' } })
    expect(await within(finder()).findByText('Nada para “xyzzy”.')).toBeTruthy()
    fireEvent.click(within(finder()).getByRole('option', { name: /Criar uma nota/ }))
    expect(await screen.findByText('xyzzy')).toBeTruthy()
  })

  it('runs a command after >', async () => {
    await seeded()
    fireEvent.keyDown(globalThis.window, { key: 'k', metaKey: true })
    fireEvent.change(input(), { target: { value: '>task' } })
    expect(options()).toEqual(['Novo quadro taskboard'])
    press('Enter')
    expect(await screen.findByLabelText('Nome do quadro')).toBeTruthy()
    expect(await screen.findByRole('region', { name: 'Talvez' })).toBeTruthy()
  })
})
