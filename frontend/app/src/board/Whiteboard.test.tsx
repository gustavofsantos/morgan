import { createMemoryClient } from '@morgan/client'
import type { MemoryClient } from '@morgan/client'
import type { Board, BoardContent, NoteInit } from '@morgan/protocol'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'

afterEach(cleanup)

const policy: NoteInit = { text: 'Política de devoluções', color: 'yellow', x: 0, y: 0, w: 260, h: 64 }
const stock: NoteInit = { text: 'Confirmar estoque', color: 'green', x: 400, y: 0, w: 260, h: 64 }

interface Opened { client: MemoryClient; board: Board; content: () => Promise<BoardContent> }

/** Opens the sample board, with these notes stored first. Notes open centred: see `screenOf`. */
async function open(notes: NoteInit[] = []): Promise<Opened> {
  const client = createMemoryClient([{ title: 'Lançamento da liquidação de verão' }])
  const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
  for (const note of notes) await client.request({ cmd: 'createNote', args: { board: board.id, note } })
  render(<App client={client} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Lançamento da liquidação de verão' }))
  await screen.findByRole('button', { name: '+ Nota' })
  if (notes.length > 0) await screen.findByText(notes[0].text)
  const content = () => client.request({ cmd: 'openBoard', args: { board: board.id } }) as Promise<BoardContent>
  return { client, board, content }
}

const wall = () => document.querySelector('.board') as HTMLElement
const noteEl = (text: string) => screen.getByText(text).closest('.note') as HTMLElement

/** Where a world point is on screen, for boards whose notes span x 0..660 (or 0..260), y 0..64, at 100%. */
function screenOf(x: number, y: number, right = 660) {
  return { clientX: innerWidth / 2 - right / 2 + x, clientY: innerHeight / 2 - 32 + y }
}

function click(element: HTMLElement, at = { clientX: 10, clientY: 10 }) {
  fireEvent.pointerDown(element, { ...at, button: 0 })
  fireEvent.pointerUp(element, at)
}

function drag(element: HTMLElement, from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }) {
  fireEvent.pointerDown(element, { ...from, button: 0 })
  fireEvent.pointerMove(wall(), { clientX: (from.clientX + to.clientX) / 2, clientY: (from.clientY + to.clientY) / 2 })
  fireEvent.pointerMove(wall(), to)
  fireEvent.pointerUp(wall(), to)
}

const key = (k: string, extra: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(globalThis as unknown as Window, { key: k, ...extra })

describe('Whiteboard: notas', () => {
  it('creates a note with a double click, text and Escape', async () => {
    const { content } = await open()
    expect(screen.getByText('Clique duas vezes para escrever uma nota.')).toBeTruthy()
    fireEvent.doubleClick(wall(), { clientX: 300, clientY: 300 })
    const field = screen.getByLabelText('Texto da nota')
    expect(screen.getByRole('button', { name: 'Amarelo' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(field, { target: { value: 'Ligar para a transportadora' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(await screen.findByText('Ligar para a transportadora')).toBeTruthy()
    await waitFor(async () => expect((await content()).notes.map((note) => note.text)).toEqual(['Ligar para a transportadora']))
    const [note] = (await content()).notes
    expect([note.w, note.h, note.author.kind]).toEqual([260, 64, 'person'])
  })

  it('lets an empty new note disappear', async () => {
    const { content } = await open()
    fireEvent.click(screen.getByRole('button', { name: '+ Nota' }))
    fireEvent.keyDown(screen.getByLabelText('Texto da nota'), { key: 'Escape' })
    expect(screen.queryByLabelText('Texto da nota')).toBeNull()
    expect((await content()).notes).toEqual([])
  })

  it('edits a note with a double click and removes it when emptied', async () => {
    const { content } = await open([policy])
    fireEvent.doubleClick(noteEl('Política de devoluções'))
    const field = screen.getByLabelText('Texto da nota')
    fireEvent.change(field, { target: { value: 'Política de devoluções\nPrazo de 30 dias' } })
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true })
    await waitFor(async () => expect((await content()).notes[0]?.text).toBe('Política de devoluções\nPrazo de 30 dias'))
    expect(screen.getByText('Política de devoluções', { selector: 'b' })).toBeTruthy()
    key('Enter')
    fireEvent.change(screen.getByLabelText('Texto da nota'), { target: { value: '  ' } })
    fireEvent.pointerDown(wall(), { clientX: 5, clientY: 700, button: 0 })
    expect(await screen.findByText('Nota removida')).toBeTruthy()
    await waitFor(async () => expect((await content()).notes).toEqual([]))
  })

  it('edits the note under the pointer when a captured double click names the wall', async () => {
    await open([policy])
    document.elementFromPoint = () => noteEl('Política de devoluções')
    fireEvent.doubleClick(wall(), screenOf(100, 30, 260))
    Reflect.deleteProperty(document, 'elementFromPoint')
    expect(screen.getByLabelText('Texto da nota')).toHaveProperty('value', 'Política de devoluções')
  })

  it('moves a note by dragging it, and Desfazer and Refazer follow', async () => {
    const { content } = await open([policy])
    const from = screenOf(100, 30, 260)
    drag(noteEl('Política de devoluções'), from, { clientX: from.clientX + 120, clientY: from.clientY + 40 })
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ x: 120, y: 40 }))
    key('z', { metaKey: true })
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ x: 0, y: 0 }))
    key('z', { metaKey: true, shiftKey: true })
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ x: 120, y: 40 }))
  })

  it('resizes a note from its corner', async () => {
    const { content } = await open([policy])
    const corner = noteEl('Política de devoluções').querySelector('.note-resize') as HTMLElement
    drag(corner, { clientX: 500, clientY: 400 }, { clientX: 560, clientY: 460 })
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ w: 320, h: 124 }))
  })

  it('snaps a resize to the size of a note nearby, with a guide, and resizes freely with Alt', async () => {
    const shelf: NoteInit = { text: 'Separar bermudas para a vitrine', color: 'blue', x: 400, y: 0, w: 300, h: 120 }
    const { content } = await open([policy, shelf])
    const corner = () => noteEl('Política de devoluções').querySelector('.note-resize') as HTMLElement
    fireEvent.pointerDown(corner(), { clientX: 500, clientY: 400, button: 0 })
    fireEvent.pointerMove(wall(), { clientX: 536, clientY: 452 })
    expect(screen.getByTestId('snap-guides').querySelectorAll('.snap-guide')).toHaveLength(4)
    fireEvent.pointerUp(wall(), { clientX: 536, clientY: 452 })
    expect(screen.queryByTestId('snap-guides')).toBeNull()
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ w: 300, h: 120 }))
    fireEvent.pointerDown(corner(), { clientX: 500, clientY: 400, button: 0 })
    fireEvent.pointerMove(wall(), { clientX: 495, clientY: 396, altKey: true })
    fireEvent.pointerUp(wall(), { clientX: 495, clientY: 396 })
    await waitFor(async () => expect((await content()).notes[0]).toMatchObject({ w: 295, h: 116 }))
  })

  it('colours the selected note and makes the colour the next one', async () => {
    const { content } = await open([policy])
    click(noteEl('Política de devoluções'))
    fireEvent.click(screen.getByRole('button', { name: 'Rosa' }))
    await waitFor(async () => expect((await content()).notes[0]?.color).toBe('pink'))
    fireEvent.doubleClick(wall(), { clientX: 100, clientY: 600 })
    expect(screen.getByRole('button', { name: 'Rosa' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('removes the selected note with Delete and brings it back with Desfazer', async () => {
    const { content } = await open([policy])
    click(noteEl('Política de devoluções'))
    key('Delete')
    expect(await screen.findByText('Nota removida')).toBeTruthy()
    expect(screen.queryByText('Política de devoluções')).toBeNull()
    await waitFor(async () => expect((await content()).notes).toEqual([]))
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(await screen.findByText('Política de devoluções')).toBeTruthy()
  })

  it('removes from the colour bar too', async () => {
    const { content } = await open([policy])
    click(noteEl('Política de devoluções'))
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    await waitFor(async () => expect((await content()).notes).toEqual([]))
  })

  it('shows a note an agent writes, in blue', async () => {
    const { client, board } = await open()
    await client.asAgent('Claude', { cmd: 'createNote', args: { board: board.id, note: { text: 'Descrições de produtos', x: 20, y: 20 } } })
    expect(await screen.findByText('Descrições de produtos')).toBeTruthy()
    expect(noteEl('Descrições de produtos').style.background).toMatch(/cbe2fa|203, 226, 250/i)
  })
})

describe('Whiteboard: linhas, colar e câmera', () => {
  it('draws a line from a note edge to another note, and removes it', async () => {
    const { content } = await open([policy, stock])
    click(noteEl('Política de devoluções'), screenOf(100, 30))
    const handle = noteEl('Política de devoluções').querySelector('.note-handle.right') as HTMLElement
    drag(handle, screenOf(260, 32), screenOf(530, 32))
    await waitFor(async () => expect((await content()).lines).toHaveLength(1))
    const line = await waitFor(() => {
      const found = document.querySelector('[data-line]')
      expect(found).not.toBeNull()
      return found as HTMLElement
    })
    fireEvent.pointerDown(line, { clientX: 1, clientY: 1, button: 0 })
    key('Backspace')
    await waitFor(async () => expect((await content()).lines).toEqual([]))
  })

  it('does not join two notes twice, nor a note to the wall', async () => {
    const { client, board, content } = await open([policy, stock])
    const [a, b] = (await content()).notes
    await client.request({ cmd: 'createLine', args: { board: board.id, from: a.id, to: b.id } })
    await waitFor(() => expect(document.querySelector('[data-line]')).not.toBeNull())
    click(noteEl('Política de devoluções'), screenOf(100, 30))
    const handle = () => noteEl('Política de devoluções').querySelector('.note-handle.right') as HTMLElement
    drag(handle(), screenOf(260, 32), screenOf(530, 32))
    click(noteEl('Política de devoluções'), screenOf(100, 30))
    drag(handle(), screenOf(260, 32), screenOf(330, 300))
    await new Promise((done) => setTimeout(done, 20))
    expect((await content()).lines).toHaveLength(1)
  })

  it('pastes text as a new note, and a copied note keeps its colour', async () => {
    const { content } = await open([{ ...policy, color: 'purple' }])
    const clip = (type: string, text: string) => {
      const data = new Map<string, string>([['text/plain', text]])
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', {
        value: { getData: (kind: string) => data.get(kind) ?? '', setData: (kind: string, value: string) => data.set(kind, value) },
      })
      act(() => { globalThis.dispatchEvent(event) })
      return data.get('text/plain')
    }
    clip('paste', 'Taças Brisa: vidro soprado')
    expect(await screen.findByText('Taças Brisa: vidro soprado')).toBeTruthy()
    click(noteEl('Política de devoluções'))
    expect(clip('copy', '')).toBe('Política de devoluções')
    clip('paste', 'Política de devoluções')
    await waitFor(async () => expect((await content()).notes.map((note) => note.color)).toEqual(['purple', 'yellow', 'purple']))
    click(noteEl('Taças Brisa: vidro soprado'))
    clip('cut', '')
    await waitFor(async () => expect((await content()).notes).toHaveLength(2))
  })

  it('zooms with the keys and the wheel, and the pill goes back to 100%', async () => {
    await open([policy])
    key('=', { metaKey: true })
    expect(screen.getByRole('button', { name: 'Voltar para 100%' }).textContent).toBe('125%')
    key('-', { ctrlKey: true })
    key('-', { ctrlKey: true })
    expect(screen.getByRole('button', { name: 'Voltar para 100%' }).textContent).toBe('80%')
    const pinch = new WheelEvent('wheel', { deltaY: -200, clientX: 10, clientY: 10, cancelable: true })
    Object.defineProperty(pinch, 'ctrlKey', { value: true })
    act(() => { wall().dispatchEvent(pinch) })
    expect(screen.getByRole('button', { name: 'Voltar para 100%' }).textContent).toBe('103%')
    fireEvent.click(screen.getByRole('button', { name: 'Voltar para 100%' }))
    expect(screen.getByRole('button', { name: 'Voltar para 100%' }).textContent).toBe('100%')
    key('0', { metaKey: true })
    expect(screen.getByRole('button', { name: 'Voltar para 100%' }).textContent).toBe('100%')
  })

  it('moves the view with a drag on the wall, the wheel, or Space over a note', async () => {
    const { content } = await open([policy])
    const world = () => (document.querySelector('.board-world') as HTMLElement).style.transform
    const start = world()
    drag(wall(), { clientX: 10, clientY: 700 }, { clientX: 60, clientY: 720 })
    expect(world()).not.toBe(start)
    const panned = world()
    act(() => { wall().dispatchEvent(new WheelEvent('wheel', { deltaX: 30, deltaY: 10, cancelable: true })) })
    expect(world()).not.toBe(panned)
    key(' ')
    expect(wall().classList.contains('grab')).toBe(true)
    const from = screenOf(100, 30, 260)
    drag(noteEl('Política de devoluções'), from, { clientX: from.clientX + 100, clientY: from.clientY })
    fireEvent.keyUp(globalThis as unknown as Window, { key: ' ' })
    expect((await content()).notes[0]).toMatchObject({ x: 0, y: 0 })
  })
})

describe('Whiteboard: falhas', () => {
  it('says so when a change cannot be saved, and drops the note', async () => {
    const { client } = await open()
    const request = client.request.bind(client)
    client.request = (command) => (command.cmd === 'createNote' ? Promise.reject(new Error('fora do ar')) : request(command))
    fireEvent.doubleClick(wall(), { clientX: 300, clientY: 300 })
    fireEvent.change(screen.getByLabelText('Texto da nota'), { target: { value: 'Vaso Alba' } })
    fireEvent.keyDown(screen.getByLabelText('Texto da nota'), { key: 'Escape' })
    expect(await screen.findByText('Não consegui salvar a mudança')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Vaso Alba')).toBeNull())
  })
})
