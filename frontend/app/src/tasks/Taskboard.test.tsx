import type { MemoryClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import type { Board, BoardContent, Note } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const column = (name: string) => screen.getByRole('region', { name })
const titles = (name: string) => within(column(name)).queryAllByRole('button').filter((button) => button.classList.contains('task'))
  .map((button) => button.querySelector('b')?.textContent)

async function boards(client: MemoryClient) {
  return (await client.request({ cmd: 'listBoards' })) as Board[]
}

async function content(client: MemoryClient, id: string) {
  return (await client.request({ cmd: 'openBoard', args: { board: id } })) as BoardContent
}

async function card(client: MemoryClient, board: string, text: string, column?: string) {
  await client.request({ cmd: 'createNote', args: { board, note: { text, x: 0, y: 0, column } } })
}

/** Opens a taskboard named Tarefas, with whatever the seed puts on it. */
async function open(seed: (client: MemoryClient, board: Board) => Promise<void> = async () => {}) {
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
  await screen.findByRole('region', { name: 'Talvez' })
  return { client, tasks, sent }
}

describe('Taskboard', () => {
  it('shows the four columns and writes a card with the composer', async () => {
    const { client, tasks } = await open()
    expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Talvez', 'Fazendo', 'Feito', 'Depois'])
    expect(screen.getByText('Taskboard', { selector: '.layout-tag' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '+ Cartão' }))
    const composer = within(column('Talvez')).getByRole('textbox', { name: 'Novo cartão' })
    fireEvent.change(composer, { target: { value: 'Comprar café\nmoído fino' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    await waitFor(() => expect(titles('Talvez')).toEqual(['Comprar café']))
    expect(screen.getByText('moído fino')).toBeTruthy()
    // The composer stays for the next card; Esc ends the run.
    expect(composer).toHaveProperty('placeholder', 'Próximo cartão…')
    fireEvent.keyDown(composer, { key: 'Escape' })
    fireEvent.blur(composer)
    expect(screen.queryByRole('textbox', { name: 'Novo cartão' })).toBeNull()
    expect((await content(client, tasks.id)).notes[0].column).toBe('maybe')
  })

  it('says how to start when empty, and writes in the colour chosen', async () => {
    const { client, tasks } = await open()
    fireEvent.click(screen.getByRole('button', { name: /Escreva o primeiro cartão/ }))
    const composer = within(column('Talvez')).getByRole('textbox', { name: 'Novo cartão' })
    fireEvent.click(within(column('Talvez')).getByRole('button', { name: 'Rosa' }))
    fireEvent.change(composer, { target: { value: 'Ligar' } })
    fireEvent.blur(composer)
    await waitFor(async () => expect((await content(client, tasks.id)).notes[0]?.color).toBe('pink'))
    expect(screen.queryByRole('button', { name: /Escreva o primeiro cartão/ })).toBeNull()
  })

  it('writes in the column whose + was pressed, and Esc gives up', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Novo cartão em Feito' }))
    const composer = within(column('Feito')).getByRole('textbox', { name: 'Novo cartão' })
    fireEvent.change(composer, { target: { value: 'Rascunho' } })
    fireEvent.keyDown(composer, { key: 'Escape' })
    fireEvent.blur(composer)
    expect(screen.queryByRole('textbox', { name: 'Novo cartão' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Novo cartão em Feito' }))
    const again = within(column('Feito')).getByRole('textbox', { name: 'Novo cartão' })
    fireEvent.change(again, { target: { value: 'Publicar' } })
    fireEvent.keyDown(again, { key: 'Enter', shiftKey: true })
    fireEvent.blur(again)
    await waitFor(() => expect(titles('Feito')).toEqual(['Publicar']))
    expect(titles('Talvez')).toEqual([])
  })

  it('opens a card, edits it and moves it to another column', async () => {
    const { client, tasks } = await open((c, board) => card(c, board.id, 'Revisar contrato'))
    fireEvent.click(await screen.findByText('Revisar contrato'))
    const sheet = screen.getByRole('dialog', { name: 'Cartão' })
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Texto do cartão' }), { target: { value: 'cláusula 4' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verde' }))
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Coluna' }))
    const fazendo = await screen.findByRole('option', { name: 'Fazendo' })
    fireEvent.pointerDown(fazendo)
    fireEvent.click(fazendo)
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }))
    await waitFor(() => expect(titles('Fazendo')).toEqual(['Revisar contrato']))
    await waitFor(async () => {
      const [note] = (await content(client, tasks.id)).notes
      expect(note).toMatchObject({ text: 'Revisar contrato\ncláusula 4', color: 'green', column: 'doing' })
    })
  })

  it('Esc closes the column menu and keeps the card open', async () => {
    await open((c, board) => card(c, board.id, 'Ligar para a gráfica'))
    fireEvent.click(await screen.findByText('Ligar para a gráfica'))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Cartão' })).getByRole('combobox', { name: 'Coluna' }))
    fireEvent.keyDown(await screen.findByRole('listbox'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Cartão' })).toBeTruthy()
  })

  it('closes a card with Esc, or a click outside, without writing when nothing changed', async () => {
    const { sent } = await open((c, board) => card(c, board.id, 'Ligar para a gráfica'))
    fireEvent.click(await screen.findByText('Ligar para a gráfica'))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByText('Ligar para a gráfica'))
    fireEvent.click(screen.getByRole('button', { name: 'Fechar o cartão' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent).not.toContain('updateNote')
  })

  it('removes a card and brings it back with Desfazer', async () => {
    await open((c, board) => card(c, board.id, 'Comprar selos'))
    fireEvent.click(await screen.findByText('Comprar selos'))
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    expect(await screen.findByText('Cartão removido')).toBeTruthy()
    expect(titles('Talvez')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(titles('Talvez')).toEqual(['Comprar selos']))
  })

  it('renames a column, and Esc keeps the name', async () => {
    const { client, tasks } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Talvez' }))
    const name = screen.getByRole('textbox', { name: 'Nome da coluna' })
    fireEvent.change(name, { target: { value: 'Ideias soltas' } })
    fireEvent.keyDown(name, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Talvez' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Talvez' }))
    const again = screen.getByRole('textbox', { name: 'Nome da coluna' })
    fireEvent.change(again, { target: { value: 'Ideias soltas' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    expect(await screen.findByRole('region', { name: 'Ideias soltas' })).toBeTruthy()
    await waitFor(async () => expect((await content(client, tasks.id)).board.columns[0].name).toBe('Ideias soltas'))
  })

  /** What lies under the pointer, as the page would say: `element` and what holds it. */
  function under(element: Element | null) {
    const chain: Element[] = []
    for (let at = element; at != null; at = at.parentElement) chain.push(at)
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => chain })
  }

  /** A card's box on the page, so the pointer can be over its top or bottom half. */
  function box(text: string, top: number) {
    const wrap = screen.getByText(text).closest('.task-wrap')!
    wrap.getBoundingClientRect = () => ({ top, height: 40, bottom: top + 40, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) })
    return wrap
  }

  /** Presses a card, moves it to (x, y) over `target`, and lets go. */
  function drag(text: string, target: Element | null, to: { x: number; y: number }, letGo = true) {
    const face = screen.getByText(text).closest('button')!
    fireEvent.pointerDown(face, { clientX: 10, clientY: 10, button: 0, pointerId: 1 })
    under(target)
    fireEvent.pointerMove(face, { clientX: to.x, clientY: to.y, pointerId: 1 })
    if (letGo) {
      fireEvent.pointerUp(face, { clientX: to.x, clientY: to.y, pointerId: 1 })
      fireEvent.click(face)
    }
    return face
  }

  it('drags a card to another column, before the card it lands on', async () => {
    const { client, tasks } = await open(async (c, board) => {
      await card(c, board.id, 'Fechar a edição', 'done')
      await card(c, board.id, 'Escrever o editorial')
    })
    await screen.findByText('Escrever o editorial')
    const face = drag('Escrever o editorial', box('Fechar a edição', 100), { x: 400, y: 110 }, false)
    // The card follows the pointer, and a line shows where it lands.
    expect(face.classList.contains('dragging')).toBe(true)
    expect(face.closest('.task-wrap')!.getAttribute('style')).toContain('translate(390px, 100px)')
    expect(screen.getByText('Fechar a edição').closest('.task-wrap')!.classList.contains('mark-before')).toBe(true)
    expect(column('Feito').classList.contains('drop-target')).toBe(true)
    fireEvent.pointerUp(face, { clientX: 400, clientY: 110, pointerId: 1 })
    fireEvent.click(face)
    await waitFor(() => expect(titles('Feito')).toEqual(['Escrever o editorial', 'Fechar a edição']))
    // The click that ends a drag does not open the card.
    expect(screen.queryByRole('dialog', { name: 'Cartão' })).toBeNull()
    await waitFor(async () => expect((await content(client, tasks.id)).notes.find((note) => note.text === 'Escrever o editorial')?.column).toBe('done'))
  })

  it('drops after the card when the pointer is on its lower half, and at the end of an empty column', async () => {
    await open(async (c, board) => {
      await card(c, board.id, 'Fechar a edição', 'done')
      await card(c, board.id, 'Revisar a capa', 'done')
      await card(c, board.id, 'Escrever o editorial')
    })
    await screen.findByText('Escrever o editorial')
    // A new card goes on top: Feito shows Revisar a capa, then Fechar a edição.
    await waitFor(() => expect(titles('Feito')).toEqual(['Revisar a capa', 'Fechar a edição']))
    drag('Escrever o editorial', box('Revisar a capa', 100), { x: 400, y: 130 })
    await waitFor(() => expect(titles('Feito')).toEqual(['Revisar a capa', 'Escrever o editorial', 'Fechar a edição']))
    drag('Revisar a capa', column('Fazendo'), { x: 700, y: 300 })
    await waitFor(() => expect(titles('Fazendo')).toEqual(['Revisar a capa']))
  })

  it('reorders inside a column, and letting go where it was writes nothing', async () => {
    const { sent } = await open(async (c, board) => {
      await card(c, board.id, 'Um')
      await card(c, board.id, 'Dois')
    })
    // A new card goes on top.
    await waitFor(() => expect(titles('Talvez')).toEqual(['Dois', 'Um']))
    drag('Dois', box('Um', 100), { x: 20, y: 130 })
    await waitFor(() => expect(titles('Talvez')).toEqual(['Um', 'Dois']))
    const moves = sent.filter((cmd) => cmd === 'moveNote').length
    drag('Dois', box('Um', 100), { x: 20, y: 130 })
    drag('Dois', box('Dois', 140), { x: 20, y: 150 })
    expect(sent.filter((cmd) => cmd === 'moveNote')).toHaveLength(moves)
    expect(titles('Talvez')).toEqual(['Um', 'Dois'])
  })

  it('writes nothing when the top card is let go in the place it left, over no card', async () => {
    const { sent } = await open(async (c, board) => {
      await card(c, board.id, 'Um')
      await card(c, board.id, 'Dois')
    })
    await waitFor(() => expect(titles('Talvez')).toEqual(['Dois', 'Um']))
    box('Um', 140)
    // The pointer is back where Dois was: only the column is under it, and Um's middle is lower.
    drag('Dois', column('Talvez'), { x: 20, y: 110 })
    expect(titles('Talvez')).toEqual(['Dois', 'Um'])
    expect(sent).not.toContain('moveNote')
  })

  it('drops between two cards when it is let go in the gap between them', async () => {
    await open(async (c, board) => {
      await card(c, board.id, 'Fechar a edição', 'done')
      await card(c, board.id, 'Revisar a capa', 'done')
      await card(c, board.id, 'Escrever o editorial')
    })
    await waitFor(() => expect(titles('Feito')).toEqual(['Revisar a capa', 'Fechar a edição']))
    box('Revisar a capa', 100)
    box('Fechar a edição', 160)
    drag('Escrever o editorial', column('Feito'), { x: 400, y: 150 })
    await waitFor(() => expect(titles('Feito')).toEqual(['Revisar a capa', 'Escrever o editorial', 'Fechar a edição']))
  })

  it('leaves the card where it was when it is let go outside the columns, or with Esc', async () => {
    const { sent } = await open(async (c, board) => card(c, board.id, 'Escrever o editorial'))
    await screen.findByText('Escrever o editorial')
    drag('Escrever o editorial', document.body, { x: 20, y: 600 })
    const face = drag('Escrever o editorial', column('Feito'), { x: 400, y: 300 }, false)
    fireEvent.keyDown(face, { key: 'Escape' })
    expect(face.classList.contains('dragging')).toBe(false)
    fireEvent.pointerUp(face, { clientX: 400, clientY: 300, pointerId: 1 })
    const cancelled = drag('Escrever o editorial', column('Feito'), { x: 400, y: 300 }, false)
    fireEvent.pointerCancel(cancelled, { pointerId: 1 })
    expect(cancelled.classList.contains('dragging')).toBe(false)
    expect(titles('Talvez')).toEqual(['Escrever o editorial'])
    expect(sent).not.toContain('moveNote')
  })

  it('opens a card that was pressed without moving, and a small wobble is still a click', async () => {
    await open(async (c, board) => card(c, board.id, 'Pagar a gráfica'))
    const face = (await screen.findByText('Pagar a gráfica')).closest('button')!
    fireEvent.pointerDown(face, { clientX: 10, clientY: 10, button: 0, pointerId: 1 })
    fireEvent.pointerMove(face, { clientX: 12, clientY: 11, pointerId: 1 })
    fireEvent.pointerUp(face, { clientX: 12, clientY: 11, pointerId: 1 })
    fireEvent.click(face)
    expect(await screen.findByRole('dialog', { name: 'Cartão' })).toBeTruthy()
  })

  it('copies a card\'s address from the menu of a right-click', async () => {
    const { client, tasks } = await open(async (c, board) => card(c, board.id, 'Pagar a gráfica'))
    const face = (await screen.findByText('Pagar a gráfica')).closest('button')!
    fireEvent.contextMenu(face, { clientX: 40, clientY: 40 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copiar endereço' }))
    const [note] = (await content(client, tasks.id)).notes
    await waitFor(() => expect(client.copied).toEqual([note.address]))
    expect(await screen.findByText('Endereço copiado')).toBeTruthy()
    // Away from the cards the system's own menu shows.
    expect(fireEvent.contextMenu(column('Talvez'))).toBe(true)
  })

  it('folds Depois after two cards', async () => {
    await open(async (c, board) => {
      for (const text of ['Um', 'Dois', 'Três', 'Quatro']) await card(c, board.id, text, 'later')
    })
    await waitFor(() => expect(titles('Depois')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: '+ 2 cartões' }))
    expect(titles('Depois')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Recolher' }))
    expect(titles('Depois')).toHaveLength(2)
  })

  it('opens the card that ⌘K found', async () => {
    await open((c, board) => card(c, board.id, 'Pagar a gráfica'))
    fireEvent.click(screen.getByRole('button', { name: 'Achar ou executar' }))
    const finder = screen.getByRole('dialog', { name: 'Achar ou executar' })
    fireEvent.change(within(finder).getByRole('textbox'), { target: { value: 'gráfica' } })
    await waitFor(() => expect(within(finder).getAllByRole('option')[0].textContent).toContain('Pagar'))
    fireEvent.keyDown(within(finder).getByRole('textbox'), { key: 'Enter' })
    const sheet = await screen.findByRole('dialog', { name: 'Cartão' })
    expect(within(sheet).getByRole('textbox', { name: 'Título do cartão' })).toHaveProperty('value', 'Pagar a gráfica')
  })

  it('links a card sent from a whiteboard back to it', async () => {
    await open(async (c, board) => {
      const ideas = (await boards(c)).find((known) => known.title === 'Ideias')!
      const made = (await c.request({ cmd: 'createNote', args: { board: ideas.id, note: { text: 'Testar o tema escuro', x: 0, y: 0 } } })) as { value: Note }
      await c.request({ cmd: 'sendNote', args: { note: made.value.id, board: board.id } })
    })
    fireEvent.click(await screen.findByText('Testar o tema escuro'))
    fireEvent.click(screen.getByRole('button', { name: 'Veio de Ideias' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renomear o quadro' }).textContent).toBe('Ideias'))
    expect(screen.queryByRole('dialog')).toBeNull()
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
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copiar endereço' }))
    const [made] = (await content(client, ideas.id)).notes
    await waitFor(() => expect(client.copied).toEqual([made.address]))
    expect(fireEvent.contextMenu(note.closest('.board')!)).toBe(true)
  })
})

describe('Enviar para taskboard', () => {
  /** Opens the whiteboard Ideias with one note selected. */
  async function selected() {
    const client = createMemoryClient([{ title: 'Tarefas', layout: 'taskboard' }, { title: 'Ideias' }])
    const ideas = (await boards(client)).find((board) => board.title === 'Ideias')!
    await client.request({ cmd: 'createNote', args: { board: ideas.id, note: { text: 'Testar o tema escuro', x: 0, y: 0 } } })
    render(<App client={client} />)
    fireEvent.click(await screen.findByText('Ideias', { selector: '.card-title .grow' }))
    const note = (await screen.findByText('Testar o tema escuro')).closest('.note') as HTMLElement
    fireEvent.pointerDown(note, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.pointerUp(note, { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByText('Enviar para taskboard'))
    return { client, ideas }
  }

  it('moves the note to Talvez of the chosen taskboard and opens it there', async () => {
    const { client, ideas } = await selected()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tarefas' }))
    expect(await screen.findByText('Nota movida para Tarefas')).toBeTruthy()
    await waitFor(() => expect(titles('Talvez')).toEqual(['Testar o tema escuro']))
    expect((await content(client, ideas.id)).notes).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(titles('Talvez')).toEqual([]))
    expect((await content(client, ideas.id)).notes).toHaveLength(1)
  })

  it('goes back with Ver no whiteboard', async () => {
    await selected()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tarefas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver no whiteboard' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renomear o quadro' }).textContent).toBe('Ideias'))
  })

  it('makes a new taskboard when asked', async () => {
    const { client } = await selected()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Novo taskboard' }))
    expect(await screen.findByText('Nota movida para um taskboard novo')).toBeTruthy()
    expect(await screen.findByLabelText('Nome do quadro')).toBeTruthy()
    await waitFor(() => expect(titles('Talvez')).toEqual(['Testar o tema escuro']))
    expect((await boards(client)).filter((board) => board.layout === 'taskboard')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(async () => expect((await boards(client)).filter((board) => board.layout === 'taskboard')).toHaveLength(1))
  })
})

describe('Open card', () => {
  const field = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name })

  it('edits the title apart from the rest, and leaves an untouched text as it was', async () => {
    const { client, tasks, sent } = await open((memory, board) => card(memory, board.id, 'Comprar café\n', 'maybe'))
    const openCard = () => fireEvent.click(within(column('Talvez')).getByText('Comprar café'))
    openCard()
    fireEvent.keyDown(field('Texto do cartão'), { key: 'Escape' })
    expect(sent).not.toContain('updateNote')
    openCard()
    expect(field('Título do cartão').value).toBe('Comprar café')
    fireEvent.keyDown(field('Título do cartão'), { key: 'Enter' })
    expect(document.activeElement).toBe(field('Texto do cartão'))
    fireEvent.change(field('Texto do cartão'), { target: { value: 'moído fino' } })
    fireEvent.keyDown(field('Texto do cartão'), { key: 'Escape' })
    await waitFor(async () => expect((await content(client, tasks.id)).notes[0].text).toBe('Comprar café\nmoído fino'))
  })
})
