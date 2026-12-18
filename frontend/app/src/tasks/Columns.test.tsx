import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { card, column, content, open, titles } from './kit'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const regions = () => screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))

/** Opens a column's menu and picks an item in it. */
async function pick(name: string, item: string) {
  fireEvent.click(screen.getByRole('button', { name: `${name} menu` }))
  fireEvent.click(await screen.findByRole('menuitem', { name: item }))
}

const columnsOf = async (client: Parameters<typeof content>[0], id: string) => (await content(client, id)).board.columns

describe('Kanban columns', () => {
  it('adds a column at the end, and Esc gives up', async () => {
    const { client, tasks } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add column' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New column' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'New column' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add column' }))
    const name = screen.getByRole('textbox', { name: 'New column' })
    fireEvent.change(name, { target: { value: 'Review' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => expect(regions()).toEqual(['Maybe', 'Doing', 'Done', 'Review']))
    expect((await columnsOf(client, tasks.id)).map((known) => known.id)).toEqual(['maybe', 'doing', 'done', 'review'])
  })

  it('colours a column and folds it into a strip', async () => {
    const { client, tasks } = await open((c, board) => card(c, { board: board.id, text: 'Ligar', column: 'doing' }))
    await pick('Doing', 'Azul')
    await waitFor(async () => expect((await columnsOf(client, tasks.id))[1].color).toBe('blue'))
    expect(column('Doing').getAttribute('data-color')).toBe('blue')
    await pick('Doing', 'Collapse')
    const expand = await screen.findByRole('button', { name: 'Expand Doing' })
    expect(titles('Doing')).toEqual([])
    await waitFor(async () => expect((await columnsOf(client, tasks.id))[1].collapsed).toBe(true))
    fireEvent.click(expand)
    expect(titles('Doing')).toEqual(['Ligar'])
    await pick('Doing', 'No color')
    await waitFor(async () => expect((await columnsOf(client, tasks.id))[1]).toMatchObject({ color: null, collapsed: false }))
  })

  it('sets a card limit, and the count says when the column is over it', async () => {
    const { client, tasks } = await open(async (c, board) => {
      await card(c, { board: board.id, text: 'Um', column: 'doing' })
      await card(c, { board: board.id, text: 'Dois', column: 'doing' })
    })
    await pick('Doing', 'Set a card limit…')
    const limit = screen.getByRole('textbox', { name: 'Card limit' })
    fireEvent.change(limit, { target: { value: '1' } })
    fireEvent.keyDown(limit, { key: 'Enter' })
    const count = await within(column('Doing')).findByText('2/1')
    expect(count.classList.contains('over')).toBe(true)
    await waitFor(async () => expect((await columnsOf(client, tasks.id))[1].limit).toBe(1))
    await pick('Doing', 'Change the card limit…')
    const again = screen.getByRole('textbox', { name: 'Card limit' })
    fireEvent.change(again, { target: { value: '' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(async () => expect((await columnsOf(client, tasks.id))[1].limit).toBeNull())
  })

  it('moves a column left and right, but not past the ends', async () => {
    const { client, tasks } = await open()
    await pick('Doing', 'Move left')
    expect(regions()).toEqual(['Doing', 'Maybe', 'Done'])
    await waitFor(async () => expect((await columnsOf(client, tasks.id)).map((known) => known.id)).toEqual(['doing', 'maybe', 'done']))
    fireEvent.click(screen.getByRole('button', { name: 'Doing menu' }))
    expect((await screen.findByRole('menuitem', { name: 'Move left' })).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move right' }))
    expect(regions()).toEqual(['Maybe', 'Doing', 'Done'])
  })

  it('keeps Maybe and Done: their menu says why they cannot be deleted', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Maybe menu' }))
    expect((await screen.findByRole('menuitem', { name: 'Delete column' })).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText(/Maybe is required on every board/)).toBeTruthy()
  })

  it('deletes an empty column at once, with Undo', async () => {
    const { client, tasks } = await open()
    await pick('Doing', 'Delete column')
    expect(await screen.findByText('Column deleted')).toBeTruthy()
    await waitFor(() => expect(regions()).toEqual(['Maybe', 'Done']))
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(regions()).toEqual(['Maybe', 'Doing', 'Done']))
    expect((await columnsOf(client, tasks.id))).toHaveLength(3)
  })

  it('asks where the cards go before deleting a column with cards', async () => {
    const { client, tasks } = await open(async (c, board) => {
      await card(c, { board: board.id, text: 'Revisar', column: 'doing' })
      await card(c, { board: board.id, text: 'Ideia', column: 'maybe' })
    })
    await pick('Doing', 'Delete column')
    const dialog = await screen.findByRole('dialog', { name: 'Delete the Doing column' })
    expect(within(dialog).getByText(/It has 1 card\./)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(regions()).toEqual(['Maybe', 'Doing', 'Done'])
    await pick('Doing', 'Delete column')
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete column' }))
    await waitFor(() => expect(titles('Maybe')).toEqual(['Revisar', 'Ideia']))
    expect(regions()).toEqual(['Maybe', 'Done'])
    const moved = (await content(client, tasks.id)).notes.find((note) => note.text === 'Revisar')
    expect(moved?.column).toBe('maybe')
    fireEvent.click(await screen.findByRole('button', { name: 'Desfazer' }))
    await waitFor(() => expect(titles('Doing')).toEqual(['Revisar']))
    expect(titles('Maybe')).toEqual(['Ideia'])
  })
})

describe('Important only', () => {
  it('shows only the important cards while it is on', async () => {
    await open(async (c, board) => {
      await card(c, { board: board.id, text: 'Normal' })
      await c.request({ cmd: 'createNote', args: { board: board.id, note: { text: 'Urgente', x: 0, y: 0, priority: 'important' } } })
    })
    await waitFor(() => expect(titles('Maybe')).toEqual(['Urgente', 'Normal']))
    const filter = screen.getByRole('button', { name: 'Important only' })
    fireEvent.click(filter)
    expect(filter.getAttribute('aria-pressed')).toBe('true')
    expect(titles('Maybe')).toEqual(['Urgente'])
    fireEvent.click(filter)
    expect(titles('Maybe')).toEqual(['Urgente', 'Normal'])
  })
})
