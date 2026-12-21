import { createMemoryClient } from '@morgan/client'
import type { MemoryClient } from '@morgan/client'
import type { Board, BoardContent, NoteInit } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    expect(await screen.findByAltText('Diagram: flowchart')).toBeTruthy()
    const box = screen.getByText('Fluxo de troca').closest<HTMLElement>('.note')!
    expect(box.querySelector<HTMLElement>('.note-scroll')!.style.maxHeight).toBe('560px')
    fireEvent.doubleClick(box)
    const field = screen.getByLabelText<HTMLTextAreaElement>('Note text')
    expect(field.value).toBe(flow)
    fireEvent.change(field, { target: { value: `${flow}\n- [x] feito` } })
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(async () => {
      const content = (await client.request({ cmd: 'openBoard', args: { board: board.id } })) as BoardContent
      expect(content.notes[0].text).toBe(`${flow}\n- [x] feito`)
    })
    expect((await screen.findByRole<HTMLInputElement>('checkbox')).checked).toBe(true)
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
    expect(screen.getByText('Diagram · sequence')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
  })

  it('finds by the source and shows the words in ⌘K', () => {
    expect(noteTitle({ text: '# Política de **devoluções**\n```math\nx^2\n```\n- prazo de `30` dias' }))
      .toBe('Política de devoluções · prazo de 30 dias')
  })
})
