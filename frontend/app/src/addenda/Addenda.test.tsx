import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Board, Note, Written } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

interface Seeded { client: MemoryClient; board: Board; note: Note }

/** A board with one note "Política de devoluções" and these addenda on it, written by the person. */
async function seed(layout: Board['layout'], texts: string[]): Promise<Seeded> {
  const client = createMemoryClient([{ title: 'Quadro', layout }])
  const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
  const init = { text: 'Política de devoluções', color: 'yellow', x: 0, y: 0, w: 260, h: 64 } as const
  const { value: note } = (await client.request({ cmd: 'createNote', args: { board: board.id, note: init } })) as Written<Note>
  for (const text of texts) await client.request({ cmd: 'addAddendum', args: { note: note.id, text } })
  return { client, board, note }
}

async function open(layout: Board['layout'], texts: string[] = []): Promise<Seeded> {
  const seeded = await seed(layout, texts)
  render(<App client={seeded.client} />)
  fireEvent.click(await screen.findByText('Quadro', { selector: '.card-title .grow' }))
  await screen.findByText('Política de devoluções')
  return seeded
}

async function addenda({ client, note }: Seeded) {
  return ((await client.request({ cmd: 'read', args: { uri: note.address } })) as Note).addenda
}

const sheets = () => document.querySelectorAll('.addenda-sheets .addenda-sheet')
const stack = () => screen.getByRole('group', { name: 'Adendos' })
const SEVEN = ['um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete']

describe('Adendos no whiteboard', () => {
  it('shows no sheet on a note without addenda', async () => {
    await open('whiteboard')
    expect(sheets()).toHaveLength(0)
  })

  it('shows three sheets for seven addenda, and the stack lists all seven until Recolher', async () => {
    await open('whiteboard', SEVEN)
    expect(sheets()).toHaveLength(3)
    const button = document.querySelector('.addenda-sheets') as HTMLElement
    expect(button.title).toMatch(/^7 adendos · último de você, /)
    fireEvent.click(button)
    expect(within(stack()).getAllByRole('listitem')).toHaveLength(7)
    expect(within(stack()).getAllByRole('listitem').at(-1)?.textContent).toContain('sete')
    fireEvent.click(screen.getByRole('button', { name: 'Recolher' }))
    expect(screen.queryByRole('group', { name: 'Adendos' })).toBeNull()
    expect(sheets()).toHaveLength(3)
  })

  it('closes the stack with Esc', async () => {
    await open('whiteboard', ['um'])
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    fireEvent.keyDown(stack(), { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Adendos' })).toBeNull()
  })

  it('adds an addendum from the colour bar without touching the note', async () => {
    const seeded = await open('whiteboard')
    const element = screen.getByText('Política de devoluções').closest('.note') as HTMLElement
    fireEvent.pointerDown(element, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.pointerUp(element, { clientX: 10, clientY: 10 })
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar adendo' }))
    const field = screen.getByLabelText('Texto do adendo')
    fireEvent.change(field, { target: { value: '  Branch feat/politica  ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(async () => expect((await addenda(seeded)).map((one) => one.text)).toEqual(['Branch feat/politica']))
    const note = (await seeded.client.request({ cmd: 'read', args: { uri: seeded.note.address } })) as Note
    expect(note.text).toBe('Política de devoluções')
    expect(await within(stack()).findByText('Branch feat/politica')).toBeTruthy()
    fireEvent.keyDown(globalThis as unknown as Window, { key: 'z', metaKey: true })
    await waitFor(async () => expect(await addenda(seeded)).toEqual([]))
  })

  it('breaks the line with Shift+Enter, and drops an empty strip with Esc', async () => {
    const seeded = await open('whiteboard', ['um'])
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: '+ Adicionar adendo' }))
    const field = screen.getByLabelText('Texto do adendo')
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByLabelText('Texto do adendo')).toBeNull()
    expect(stack()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '+ Adicionar adendo' }))
    fireEvent.keyDown(screen.getByLabelText('Texto do adendo'), { key: 'Enter' })
    expect(screen.queryByLabelText('Texto do adendo')).toBeNull()
    expect(await addenda(seeded)).toHaveLength(1)
  })

  it('removes an addendum with Apagar and brings it back with Desfazer', async () => {
    const seeded = await open('whiteboard', ['um', 'dois'])
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    const [first] = within(stack()).getAllByRole('listitem')
    fireEvent.click(within(first).getByRole('button', { name: 'Apagar' }))
    expect(await screen.findByText('Adendo apagado')).toBeTruthy()
    await waitFor(async () => expect((await addenda(seeded)).map((one) => one.text)).toEqual(['dois']))
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(async () => expect((await addenda(seeded)).map((one) => one.text)).toEqual(['um', 'dois']))
  })

  it('copies an addendum', async () => {
    const seeded = await open('whiteboard', ['Combinado com a Ana'])
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    fireEvent.click(within(stack()).getByRole('button', { name: 'Copiar' }))
    expect(await screen.findByText('Adendo copiado')).toBeTruthy()
    expect(seeded.client.copied.at(-1)).toBe('Combinado com a Ana')
  })

  it('makes only http(s) a link, opened in the system browser', async () => {
    const seeded = await open('whiteboard', ['Branch feat/exportar-quadro, PR https://github.com/loja/site/pull/42.'])
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    const links = within(stack()).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['github.com/loja/site/pull/42'])
    expect(within(stack()).getByText(/feat\/exportar-quadro/).tagName).toBe('SPAN')
    fireEvent.click(links[0])
    await waitFor(() => expect(seeded.client.visited).toEqual(['https://github.com/loja/site/pull/42']))
  })

  it('outlines the bottom sheet when an agent adds one, until the stack opens', async () => {
    const seeded = await open('whiteboard', ['um'])
    await seeded.client.asAgent('Claude Code', { cmd: 'addAddendum', args: { note: seeded.note.id, text: 'PR aberto' } })
    expect(await screen.findByText('Claude Code adicionou 1 adendo em Política de devoluções')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('.addenda-sheet.fresh')).not.toBeNull())
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    expect(within(stack()).getByText('Claude Code')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Recolher' }))
    expect(document.querySelector('.addenda-sheet.fresh')).toBeNull()
  })
})

describe('Adendos no taskboard', () => {
  it('shows the sheets under a card, and an open stack sits in the column, pushing the cards below', async () => {
    await open('taskboard', ['um', 'dois'])
    expect(sheets()).toHaveLength(2)
    fireEvent.click(document.querySelector('.addenda-sheets') as HTMLElement)
    expect(stack().closest('.task-wrap')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Recolher' }))
    expect(sheets()).toHaveLength(2)
  })

  it('shows the addenda open, with no Recolher, on the open card', async () => {
    await open('taskboard', ['um'])
    fireEvent.click(screen.getByText('Política de devoluções').closest('button') as HTMLElement)
    const sheet = await screen.findByRole('dialog')
    const group = within(sheet).getByRole('group', { name: 'Adendos' })
    expect(within(group).getByText('um')).toBeTruthy()
    expect(within(group).queryByRole('button', { name: 'Recolher' })).toBeNull()
  })
})
