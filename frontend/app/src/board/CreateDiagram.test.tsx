import { createMemoryClient } from '@morgan/client'
import type { Board, BoardContent } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'
import { overlaps } from './geometry'

afterEach(cleanup)

/** Opens the summer board of the sample, a whiteboard with no diagram yet. */
async function open() {
  const client = createMemoryClient([{ title: 'Lançamento da liquidação de verão' }])
  const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
  render(<App client={client} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Lançamento da liquidação de verão' }))
  await screen.findByRole('button', { name: '+ Note' })
  const diagrams = async () => ((await client.request({ cmd: 'openBoard', args: { board: board.id } })) as BoardContent).diagrams
  return { client, diagrams }
}

const form = () => screen.getByRole('dialog', { name: 'New diagram' })

/** Fills the form and presses "Create diagram". */
async function create(name: string, template?: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: '+ Diagram' }))
  fireEvent.change(screen.getByLabelText('Diagram name'), { target: { value: name } })
  if (template != null) fireEvent.click(screen.getByRole('button', { name: template }))
  fireEvent.click(screen.getByRole('button', { name: 'Create diagram' }))
}

describe('New diagram', () => {
  it('"+ Diagram" opens the form with the name empty and the first template chosen', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: '+ Diagram' }))
    expect(form()).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>('Diagram name').value).toBe('')
    expect(screen.getByRole('button', { name: /^Architecture/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^Flow/ }).getAttribute('aria-pressed')).toBe('false')
  })

  it('creates a named diagram from the chosen template, placed on the board', async () => {
    const { diagrams } = await open()
    await create('Fluxo de cadastro', /^Flow/)
    expect(await screen.findByRole('region', { name: 'Diagram Fluxo de cadastro' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'New diagram' })).toBeNull()
    await waitFor(async () => {
      const [made] = await diagrams()
      expect(made).toMatchObject({ title: 'Fluxo de cadastro', notation: { template: 'fluxo' } })
    })
  })

  it('a diagram on the wall takes away the hint of an empty whiteboard', async () => {
    const { diagrams } = await open()
    expect(screen.getByText('Double-click to add a note · N')).toBeTruthy()
    await create('Fluxo de devoluções e trocas')
    await waitFor(async () => expect(await diagrams()).toHaveLength(1))
    await screen.findByRole('region', { name: 'Diagram Fluxo de devoluções e trocas' })
    expect(screen.queryByText('Double-click to add a note · N')).toBeNull()
  })

  it('an empty name makes a diagram called Untitled', async () => {
    const { diagrams } = await open()
    await create('')
    expect(await screen.findByRole('region', { name: 'Diagram Untitled' })).toBeTruthy()
    await waitFor(async () => expect((await diagrams())[0]?.title).toBe('Untitled'))
  })

  it('Blank copies a notation with no types', async () => {
    const { diagrams } = await open()
    await create('Desenho livre', /^Blank/)
    await screen.findByRole('region', { name: 'Diagram Desenho livre' })
    await waitFor(async () => {
      const [made] = await diagrams()
      expect(made?.notation.nodeTypes).toEqual([])
    })
  })

  it('Esc and Cancelar close the form and make nothing', async () => {
    const { diagrams } = await open()
    fireEvent.click(screen.getByRole('button', { name: '+ Diagram' }))
    fireEvent.keyDown(form(), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'New diagram' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '+ Diagram' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'New diagram' })).toBeNull()
    expect(await diagrams()).toEqual([])
  })

  it('a second diagram is not placed over the first', async () => {
    const { diagrams } = await open()
    await create('Primeiro')
    await screen.findByRole('region', { name: 'Diagram Primeiro' })
    await create('Segundo')
    await screen.findByRole('region', { name: 'Diagram Segundo' })
    await waitFor(async () => expect((await diagrams()).length).toBe(2))
    const [first, second] = await diagrams()
    expect(overlaps(first, second)).toBe(false)
  })
})
