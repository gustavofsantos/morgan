import { createMemoryClient } from '@morgan/client'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../App'
import { agent, boards, column, content, open, press, task, titles } from './kit'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  globalThis.history.replaceState(null, '', '/')
})

const page = () => screen.getByRole('dialog', { name: /^[A-Z]+-\d+ / })
const regions = () => screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))

describe('Taskboard', () => {
  it('shows the statuses as columns and writes a task with C, with its key', async () => {
    const { client, tasks } = await open()
    expect(regions()).toEqual(['Backlog', 'Todo', 'In Progress', 'Done'])
    press('c')
    const title = within(column('Backlog')).getByRole('textbox', { name: 'Task title' })
    // A letter while writing is a letter.
    fireEvent.keyDown(title, { key: 'c' })
    expect(screen.getAllByRole('textbox', { name: 'Task title' })).toHaveLength(1)
    fireEvent.change(title, { target: { value: 'Comprar café' } })
    fireEvent.change(within(column('Backlog')).getByRole('textbox', { name: 'Description' }), { target: { value: 'moído fino' } })
    fireEvent.keyDown(title, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(titles('Backlog')).toEqual(['Comprar café']))
    expect(title).toHaveProperty('placeholder', 'Next task…')
    fireEvent.keyDown(title, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Task title' })).toBeNull()
    expect(screen.getByRole('button', { name: 'TAR-1 Comprar café' })).toBeTruthy()
    const [made] = (await content(client, tasks.id)).tasks
    expect(made).toMatchObject({ title: 'Comprar café', description: 'moído fino', status: 'backlog', priority: 'none' })
  })

  it('writes in a column from its + and saves what was written on leaving', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'New task in Done' }))
    const title = within(column('Done')).getByRole('textbox', { name: 'Task title' })
    fireEvent.change(title, { target: { value: 'Publicar' } })
    fireEvent.blur(title)
    await waitFor(() => expect(titles('Done')).toEqual(['Publicar']))
  })

  it('moves with J, K, H and L, opens with Enter, edits on the page and closes with Esc', async () => {
    const { client, tasks } = await open(async (c, board) => {
      await task(c, board.id, { title: 'Segundo', status: 'todo' })
      await task(c, board.id, { title: 'Primeiro', status: 'todo' })
      await task(c, board.id, { title: 'Fazendo', status: 'in-progress' })
    })
    press('j')
    press('j')
    press('l')
    press('h')
    press('k')
    press('Enter')
    expect(within(page()).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Primeiro')
    const description = within(page()).getByRole('textbox', { name: 'Description' })
    fireEvent.change(description, { target: { value: 'antes do almoço' } })
    fireEvent.blur(description)
    expect(within(page()).getByText(/Lifetime 0 days · 0 days in Todo/)).toBeTruthy()
    press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(async () => expect((await content(client, tasks.id)).tasks.find((one) => one.title === 'Primeiro')?.description).toBe('antes do almoço'))
  })

  it('draws the description as Markdown and shows its source on a click', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Política', description: 'Prazo **30 dias**' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Política' }))
    expect(within(page()).getByText('30 dias').tagName).toBe('STRONG')
    fireEvent.click(within(page()).getByRole('button', { name: 'Edit the description' }))
    const source = within(page()).getByRole('textbox', { name: 'Description' })
    expect(source).toHaveProperty('value', 'Prazo **30 dias**')
    fireEvent.change(source, { target: { value: 'Prazo de 7 dias' } })
    fireEvent.keyDown(source, { key: 'Escape' })
    await waitFor(async () => expect((await content(client, tasks.id)).tasks[0].description).toBe('Prazo de 7 dias'))
  })

  it('changes status and priority from the keys, with the menu and its digits', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Revisar contrato' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Revisar contrato' }))
    press('s')
    const status = screen.getByRole('dialog', { name: 'Change status' })
    fireEvent.change(within(status).getByRole('textbox'), { target: { value: 'prog' } })
    fireEvent.keyDown(within(status).getByRole('textbox'), { key: 'Enter' })
    press('p')
    fireEvent.keyDown(within(screen.getByRole('dialog', { name: 'Change priority' })).getByRole('textbox'), { key: '2' })
    press('Escape')
    await waitFor(() => expect(titles('In Progress')).toEqual(['Revisar contrato']))
    expect(within(column('In Progress')).getByTitle('Urgent')).toBeTruthy()
    await waitFor(async () => expect((await content(client, tasks.id)).tasks[0]).toMatchObject({ status: 'in-progress', priority: 'urgent' }))
  })

  it('gives a task to an agent only once Undo is gone, and Undo keeps it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { client, tasks } = await open(async (c, board) => {
      await agent(c, 'Textos', 'textos-loja')
      await task(c, board.id, { title: 'Página de produto' })
      await task(c, board.id, { title: 'Vitrine' })
    })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-2 Vitrine' }))
    const assign = () => {
      press('a')
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Assign to' })).getByText('Textos · #textos-loja'))
    }
    assign()
    expect(screen.getByRole('status').textContent).toContain('TAR-2 goes to Textos\'s mailbox')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('status')).toBeNull()
    press('Escape')
    press('j')
    assign()
    await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
    await waitFor(() => expect(client.woken).toHaveLength(1))
    const given = (await content(client, tasks.id)).tasks.find((one) => one.title === 'Página de produto')
    expect(given?.assignee).toMatchObject({ kind: 'agent' })
    await waitFor(() => expect(within(column('Backlog')).getByText('Queued')).toBeTruthy())
    press('i')
    await waitFor(async () => expect((await content(client, tasks.id)).tasks.find((one) => one.id === given?.id)?.assignee).toEqual({ kind: 'person' }))
  })

  it('shows the agent\'s thread on the task\'s page, and the answer goes back to the agent', async () => {
    const { client } = await open(async (c, board) => {
      const textos = await agent(c, 'Textos', 'textos-loja')
      await task(c, board.id, { title: 'Página de produto', assignee: { kind: 'agent', id: textos.id } })
    })
    const card = await screen.findByRole('button', { name: 'TAR-1 Página de produto' })
    expect(within(card).getByText('Queued')).toBeTruthy()
    fireEvent.click(card)
    const thread = await within(page()).findByRole('region', { name: 'Textos\'s thread' })
    expect(within(thread).getByText(/You have a task on the taskboard/)).toBeTruthy()
    fireEvent.change(within(thread).getByRole('textbox', { name: 'Reply' }), { target: { value: 'Use o tom da loja' } })
    fireEvent.click(within(thread).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(within(page()).getByText('Use o tom da loja')).toBeTruthy())
    expect(client.woken).toHaveLength(2)
  })

  it('shows a list with ⌘B, grouped by priority from Display, and filters with F', async () => {
    await open(async (c, board) => {
      await task(c, board.id, { title: 'Alta', priority: 'high' })
      await task(c, board.id, { title: 'Baixa', priority: 'low' })
    })
    press('b', { metaKey: true })
    expect(regions()).toEqual(['Backlog', 'Todo', 'In Progress', 'Done'])
    expect(screen.getByRole('button', { name: 'TAR-2 Baixa' }).classList.contains('task-row')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Display' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Display' })).getByRole('combobox', { name: 'Grouping' }))
    const priority = await screen.findByRole('option', { name: 'Priority' })
    fireEvent.pointerDown(priority)
    fireEvent.click(priority)
    await waitFor(() => expect(regions()).toEqual(['High', 'Low']))
    press('f')
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter' }), { target: { value: 'bai' } })
    expect(regions()).toEqual(['Low'])
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter' }), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Show as board' }))
    expect(regions()).toHaveLength(4)
  })

  it('adds, renames and removes statuses, and changes the key prefix', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Revisar', status: 'todo' }) })
    const settings = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Display' }))
      fireEvent.click(screen.getByRole('button', { name: 'Statuses and key prefix…' }))
      return screen.getByRole('dialog', { name: 'Statuses' })
    }
    fireEvent.click(within(settings()).getByRole('button', { name: 'Add a status to Started' }))
    const name = await screen.findByRole('textbox', { name: 'Name of New status' })
    fireEvent.change(name, { target: { value: 'In Review' } })
    fireEvent.blur(name)
    fireEvent.click(await screen.findByRole('button', { name: 'Move In Review up' }))
    const prefix = screen.getByRole('textbox', { name: 'Key prefix' })
    fireEvent.change(prefix, { target: { value: 'loj' } })
    fireEvent.blur(prefix)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Statuses' })).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(regions()).toEqual(['Backlog', 'Todo', 'In Review', 'In Progress', 'Done']))
    expect(await screen.findByRole('button', { name: 'LOJ-1 Revisar' })).toBeTruthy()
    fireEvent.click(within(settings()).getByRole('button', { name: 'Delete In Review' }))
    await waitFor(async () => expect((await content(client, tasks.id)).board.statuses).toHaveLength(5))
    // Esc closes the statuses wherever the focus is.
    press('Escape')
    expect(screen.queryByRole('dialog', { name: 'Statuses' })).toBeNull()
  })

  it('deletes a task from its page, with Undo', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Apagar' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Apagar' }))
    fireEvent.click(within(page()).getByRole('button', { name: 'Delete task' }))
    await waitFor(async () => expect((await content(client, tasks.id)).tasks).toHaveLength(0))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await content(client, tasks.id)).tasks).toHaveLength(1))
  })

  it('opens the task that ⌘K found', async () => {
    await open(async (c, board) => { await task(c, board.id, { title: 'Pagar a gráfica' }) })
    fireEvent.click(screen.getByRole('button', { name: 'Find or run' }))
    const finder = screen.getByRole('dialog', { name: 'Find or run' })
    fireEvent.change(within(finder).getByRole('textbox'), { target: { value: 'gráfica' } })
    await waitFor(() => expect(within(finder).getAllByRole('option')[0].textContent).toContain('TAR-1 Pagar'))
    fireEvent.keyDown(within(finder).getByRole('textbox'), { key: 'Enter' })
    expect(within(await screen.findByRole('dialog', { name: 'TAR-1 Pagar a gráfica' })).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Pagar a gráfica')
  })
})

describe('Create task from a whiteboard note', () => {
  /** Opens the whiteboard Ideias with one note selected and its Create task menu open. */
  async function selected() {
    const client = createMemoryClient([{ title: 'Tarefas', layout: 'taskboard' }, { title: 'Ideias' }])
    const ideas = (await boards(client)).find((board) => board.title === 'Ideias')!
    await client.request({ cmd: 'createNote', args: { board: ideas.id, note: { text: 'Testar o tema escuro\nno Linux', x: 0, y: 0 } } })
    render(<App client={client} />)
    fireEvent.click(await screen.findByText('Ideias', { selector: '.card-title .grow' }))
    const note = (await screen.findByText('Testar o tema escuro')).closest('.note') as HTMLElement
    fireEvent.pointerDown(note, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.pointerUp(note, { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByText('Create task'))
    return { client, ideas }
  }

  it('makes a task of the note on the chosen taskboard; the note stays', async () => {
    const { client, ideas } = await selected()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tarefas' }))
    expect(await screen.findByText('TAR-1 created in Tarefas')).toBeTruthy()
    await waitFor(() => expect(titles('Backlog')).toEqual(['Testar o tema escuro']))
    expect((await content(client, ideas.id)).notes).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Back to the whiteboard' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename the board' }).textContent).toBe('Ideias'))
  })

  it('makes a new taskboard when asked, all of it one Undo', async () => {
    const { client } = await selected()
    fireEvent.click(screen.getByRole('menuitem', { name: 'New kanban' }))
    expect(await screen.findByText('UNT-1 created in a new kanban')).toBeTruthy()
    expect(await screen.findByLabelText('Board name')).toBeTruthy()
    expect((await boards(client)).filter((board) => board.layout === 'taskboard')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await boards(client)).filter((board) => board.layout === 'taskboard')).toHaveLength(1))
  })
})

describe('Menu of a note on the whiteboard', () => {
  it('copies the note\'s address, and leaves the system menu to a note being written', async () => {
    const client = createMemoryClient([{ title: 'Ideias' }])
    const ideas = (await boards(client)).find((board) => board.title === 'Ideias')!
    await client.request({ cmd: 'createNote', args: { board: ideas.id, note: { text: 'Política de devoluções', x: 0, y: 0 } } })
    render(<App client={client} />)
    fireEvent.click(await screen.findByText('Ideias', { selector: '.card-title .grow' }))
    const note = (await screen.findByText('Política de devoluções')).closest('.note') as HTMLElement
    fireEvent.contextMenu(note, { clientX: 30, clientY: 30 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy address' }))
    const [made] = (await content(client, ideas.id)).notes
    await waitFor(() => expect(client.copied).toEqual([made.address]))
    expect(fireEvent.contextMenu(note.closest('.board')!)).toBe(true)
  })
})
