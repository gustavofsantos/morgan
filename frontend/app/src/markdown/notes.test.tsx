import { createMemoryClient } from '@morgan/client'
import type { MemoryClient } from '@morgan/client'
import type { Board, BoardContent, NoteInit } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../App'
import { NoteView } from '../board/NoteView'
import { noteTitle } from '../finder/rows'

// Mermaid needs a real browser to measure text: here it draws a fixed picture.
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn(async () => ({ svg: '<svg viewBox="0 0 200 100"></svg>' })) } }))

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const flow = 'Fluxo de troca\n**Prazo**: 30 dias\n```mermaid\nflowchart LR\n  pedido --> troca\n```'

async function seeded(boards: { title: string; layout?: 'taskboard' }[], seed: (client: MemoryClient, board: Board) => Promise<void>) {
  const client = createMemoryClient(boards)
  const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
  await seed(client, board)
  render(<App client={client} />)
  return { client, board }
}

describe('Notas em Markdown', () => {
  it('draws a whiteboard note as Markdown and edits its source in place', async () => {
    const note: NoteInit = { text: flow, color: 'blue', x: 0, y: 0, w: 260, h: 64 }
    const { client, board } = await seeded([{ title: 'Lançamento da liquidação de verão' }], async (one, target) => {
      await one.request({ cmd: 'createNote', args: { board: target.id, note } })
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Lançamento da liquidação de verão' }))
    expect((await screen.findByText('Prazo')).tagName).toBe('STRONG')
    expect(await screen.findByAltText('Diagrama: fluxograma')).toBeTruthy()
    const box = screen.getByText('Fluxo de troca').closest<HTMLElement>('.note')!
    expect(box.querySelector<HTMLElement>('.note-scroll')!.style.maxHeight).toBe('560px')
    fireEvent.doubleClick(box)
    const field = screen.getByLabelText<HTMLTextAreaElement>('Texto da nota')
    expect(field.value).toBe(flow)
    fireEvent.change(field, { target: { value: `${flow}\n- [x] feito` } })
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(async () => {
      const content = (await client.request({ cmd: 'openBoard', args: { board: board.id } })) as BoardContent
      expect(content.notes[0].text).toBe(`${flow}\n- [x] feito`)
    })
    expect((await screen.findByRole<HTMLInputElement>('checkbox')).checked).toBe(true)
  })

  it('shows a closed card by its title and an open card drawn, with its source a click away', async () => {
    const { client, board } = await seeded([{ title: 'Tarefas', layout: 'taskboard' }], async (one, target) => {
      await one.request({ cmd: 'createNote', args: { board: target.id, note: { text: flow, x: 0, y: 0 } } })
    })
    fireEvent.click(await screen.findByText('Tarefas', { selector: '.card-title .grow' }))
    const card = (await screen.findByText('Fluxo de troca')).closest<HTMLElement>('.task')!
    // Closed, a card shows its title; a mark says it has more.
    expect(within(card).queryByText('Prazo')).toBeNull()
    expect(within(card).getByTitle('Has a description')).toBeTruthy()
    fireEvent.click(card)
    const sheet = screen.getByRole('dialog', { name: 'Card' })
    expect(await within(sheet).findByAltText('Diagrama: fluxograma')).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ampliar' }))
    expect(screen.getByRole('dialog', { name: 'Diagrama ampliado: Fluxo de troca' })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Diagrama ampliado: Fluxo de troca' }), { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Card' })).toBeTruthy()
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Edit the description' }), { key: 'Enter' })
    const body = within(sheet).getByLabelText<HTMLTextAreaElement>('Description')
    expect(body.value).toBe(flow.slice(flow.indexOf('\n') + 1))
    fireEvent.change(body, { target: { value: 'Só texto agora' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close the card' }))
    await waitFor(async () => {
      const content = (await client.request({ cmd: 'openBoard', args: { board: board.id } })) as BoardContent
      expect(content.notes[0].text).toBe('Fluxo de troca\nSó texto agora')
    })
  })

  it('keeps a renamed title when the body was only shown', async () => {
    const { client, board } = await seeded([{ title: 'Tarefas', layout: 'taskboard' }], async (one, target) => {
      await one.request({ cmd: 'createNote', args: { board: target.id, note: { text: 'Título\ncorpo **forte**', x: 0, y: 0 } } })
    })
    fireEvent.click(await screen.findByText('Tarefas', { selector: '.card-title .grow' }))
    fireEvent.click((await screen.findByText('Título')).closest<HTMLElement>('.task')!)
    const sheet = screen.getByRole('dialog', { name: 'Card' })
    fireEvent.click(within(sheet).getByText('forte'))
    expect(within(sheet).getByLabelText('Description')).toBeTruthy()
    fireEvent.change(within(sheet).getByLabelText('Card title'), { target: { value: 'Novo título' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close the card' }))
    await waitFor(async () => {
      const content = (await client.request({ cmd: 'openBoard', args: { board: board.id } })) as BoardContent
      expect(content.notes[0].text).toBe('Novo título\ncorpo **forte**')
    })
  })

  it('shows a member of a diagram with its inline marks and a chip', () => {
    render(
      <div className="board-world">
        <NoteView note={{ id: 'n', text: '## API de **trocas**\nchama `POST /trocas`\n```mermaid\nsequenceDiagram\n```', color: 'yellow', x: 0, y: 0, w: 260, h: 64 }}
          selected={false} editing={null} member={{ name: 'serviço', stripe: 'blue', fill: 'yellow' }}
          measure={() => undefined} onType={() => undefined} onFinish={() => undefined} />
      </div>,
    )
    expect(screen.getByText('trocas').tagName).toBe('STRONG')
    expect(screen.getByText('POST /trocas').tagName).toBe('CODE')
    expect(screen.getByText('Diagrama · sequência')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
  })

  it('finds by the source and shows the words in ⌘K', () => {
    expect(noteTitle({ text: '# Política de **devoluções**\n```math\nx^2\n```\n- prazo de `30` dias' }))
      .toBe('Política de devoluções · prazo de 30 dias')
  })
})
