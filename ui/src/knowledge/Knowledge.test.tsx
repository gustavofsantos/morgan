import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardInfo } from '../board/core'
import type { TagNode } from '../tags/core'
import { Knowledge } from './Knowledge'
import type * as KnowledgeCore from './knowledgeCore'
import { loadKnowledge, NO_FILTERS, placeContent, type KnowledgeData, type KnowledgeFilters, type KnowledgeItem } from './knowledgeCore'

vi.mock('./knowledgeCore', async (importOriginal) => ({
  ...(await importOriginal<typeof KnowledgeCore>()),
  loadKnowledge: vi.fn(),
  placeContent: vi.fn(),
}))
vi.mock('../home/homeCore', () => ({ watchChanges: vi.fn(() => () => undefined) }))

const NOW = 1_000_000_000_000
const MINUTE = 60_000

const board = (id: string, title: string, extra: Partial<BoardInfo> = {}): BoardInfo => ({
  board_id: id,
  title,
  pinned: false,
  archived_at: null,
  node_count: 1,
  updated_at: NOW,
  ...extra,
})

function item(id: string, extra: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return { content_id: id, kind: 'doc', title: id, updated_at: NOW - 4 * MINUTE, archived_at: null, tags: [], placements: [], ...extra }
}

const billing: TagNode = {
  id: 't1',
  name: 'billing',
  path: 'billing',
  count: 0,
  total: 0,
  children: [{ id: 't2', name: 'sap', path: 'billing/sap', count: 0, total: 0, children: [] }],
}

const posting = item('d1', {
  title: 'Posting rules',
  tags: [{ id: 't2', path: 'billing/sap' }],
  placements: [
    { board_id: 'b1', node_id: 'n1' },
    { board_id: 'b2', node_id: 'n2' },
  ],
})
const idea = item('p1', { kind: 'postit', title: 'call bank', updated_at: NOW - 2 * 60 * MINUTE })
const library = [posting, idea]
const boards = [board('b1', 'Platform finance'), board('b2', 'Ledger design', { archived_at: 5 }), board('b3', 'Roadmap')]

function data(items: KnowledgeItem[], extra: Partial<KnowledgeData> = {}): KnowledgeData {
  return { items, all: library, tags: [billing], boards, loadedAt: NOW, ...extra }
}

const load = vi.mocked(loadKnowledge)

beforeEach(() => {
  load.mockReset()
  load.mockImplementation(async (filters: KnowledgeFilters) => ({ data: data(library), filters }))
})
afterEach(() => cleanup())

async function show(openBoard = vi.fn(), goHome = vi.fn()) {
  render(<Knowledge openBoard={openBoard} goHome={goHome} />)
  await screen.findByRole('table', { name: 'Everything' })
  return { openBoard, goHome }
}

describe('Knowledge', () => {
  it('lists every doc and note with kind, tags, boards and last change', async () => {
    await show()
    const rows = within(screen.getByRole('table', { name: 'Everything' })).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('Posting rules')
    expect(rows[0]?.textContent).toContain('Document')
    expect(rows[0]?.textContent).toContain('billing/sap')
    expect(rows[0]?.textContent).toContain('Platform finance, Ledger design')
    expect(rows[0]?.textContent).toContain('edited 4 min ago')
    expect(rows[1]?.textContent).toContain('Note')
    expect(rows[1]?.textContent).toContain('No board')
  })

  it('counts items in the nav: everything, tags with descendants, kinds and unplaced', async () => {
    await show()
    const nav = screen.getByRole('navigation', { name: 'Filters' })
    expect(within(nav).getByRole('button', { name: /Everything/ }).textContent).toContain('2')
    expect(within(nav).getByRole('button', { name: /^billing/ }).textContent).toContain('1')
    expect(within(nav).getByRole('button', { name: /Notes/ }).textContent).toContain('1')
    expect(within(nav).getByRole('button', { name: /Not on any board/ }).textContent).toContain('1')
    fireEvent.click(within(nav).getByRole('button', { name: 'Collapse billing' }))
    expect(within(nav).queryByRole('button', { name: /^sap/ })).toBeNull()
  })

  it('sends each filter to the query, and Everything clears them', async () => {
    await show()
    const nav = screen.getByRole('navigation', { name: 'Filters' })
    fireEvent.click(within(nav).getByRole('button', { name: /^sap/ }))
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ ...NO_FILTERS, tag: { id: 't2', path: 'billing/sap' } }))
    fireEvent.click(within(nav).getByRole('button', { name: /Documents/ }))
    await waitFor(() => expect(load.mock.lastCall?.[0].kind).toBe('doc'))
    fireEvent.click(within(nav).getByRole('button', { name: /Not on any board/ }))
    await waitFor(() => expect(load.mock.lastCall?.[0].placement).toEqual({ kind: 'unplaced' }))
    fireEvent.change(within(nav).getByRole('combobox', { name: 'On board' }), { target: { value: 'b1' } })
    await waitFor(() => expect(load.mock.lastCall?.[0].placement).toEqual({ kind: 'board', boardId: 'b1' }))
    expect(await screen.findByRole('heading', { name: '#billing/sap' })).toBeTruthy()
    fireEvent.click(within(nav).getByRole('button', { name: /Archived/ }))
    await waitFor(() => expect(load.mock.lastCall?.[0].archived).toBe(true))
    expect(await screen.findByRole('heading', { name: 'Archived' })).toBeTruthy()

    fireEvent.click(within(nav).getByRole('button', { name: /Everything/ }))
    await waitFor(() => expect(load).toHaveBeenLastCalledWith(NO_FILTERS))
  })

  it('a second click on a filter turns it off', async () => {
    await show()
    const nav = screen.getByRole('navigation', { name: 'Filters' })
    fireEvent.click(within(nav).getByRole('button', { name: /Notes/ }))
    await screen.findByRole('heading', { name: 'Notes' })
    fireEvent.click(within(nav).getByRole('button', { name: /Notes/ }))
    await screen.findByRole('heading', { name: 'Everything' })
    fireEvent.click(within(nav).getByRole('button', { name: /Not on any board/ }))
    await screen.findByRole('heading', { name: 'Not on any board' })
    fireEvent.click(within(nav).getByRole('button', { name: /Not on any board/ }))
    await screen.findByRole('heading', { name: 'Everything' })
    fireEvent.change(within(nav).getByRole('combobox', { name: 'On board' }), { target: { value: 'b1' } })
    await screen.findByRole('heading', { name: 'On Platform finance' })
    fireEvent.change(within(nav).getByRole('combobox', { name: 'On board' }), { target: { value: '' } })
    expect(await screen.findByRole('heading', { name: 'Everything' })).toBeTruthy()
  })

  it('searches the text typed in the box', async () => {
    await show()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search notes and documents' }), { target: { value: 'posting' } })
    await waitFor(() => expect(load.mock.lastCall?.[0].text).toBe('posting'))
    expect(await screen.findByRole('heading', { name: 'Matching “posting”' })).toBeTruthy()
  })

  it('previews the selected item and opens a board it sits on', async () => {
    const { openBoard } = await show()
    fireEvent.click(screen.getByRole('button', { name: /Posting rules/ }))
    const preview = screen.getByRole('complementary', { name: 'Preview' })
    expect(within(preview).getByRole('heading', { name: 'Posting rules' })).toBeTruthy()
    expect(preview.textContent).toContain('Document')
    expect(preview.textContent).toContain('billing/sap')
    fireEvent.click(within(preview).getByRole('button', { name: 'Ledger design (archived)' }))
    expect(openBoard).toHaveBeenCalledWith('b2')
    fireEvent.click(within(preview).getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByRole('complementary', { name: 'Preview' })).toBeNull()
  })

  it('previews an unplaced, untagged, archived note', async () => {
    load.mockImplementation(async (filters) => ({ data: data([{ ...idea, title: ' ', archived_at: 9 }]), filters }))
    await show()
    fireEvent.click(screen.getByRole('button', { name: /Empty note/ }))
    const preview = screen.getByRole('complementary', { name: 'Preview' })
    expect(preview.textContent).toContain('Note · Archived')
    expect(preview.textContent).toContain('No tags')
    expect(preview.textContent).toContain('Not on any board')
  })

  it('goes back to Whiteboards from the section nav', async () => {
    const { goHome } = await show()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Whiteboards' }))
    expect(goHome).toHaveBeenCalled()
  })

  it('says when the library is empty, and when nothing matches', async () => {
    load.mockImplementation(async (filters) => ({ data: data([], { all: [] }), filters }))
    render(<Knowledge openBoard={vi.fn()} goHome={vi.fn()} />)
    expect(await screen.findByText('No notes or documents yet. Add them on a whiteboard.')).toBeTruthy()
    cleanup()

    load.mockImplementation(async (filters) => ({ data: data([]), filters: { ...filters, kind: 'doc' } }))
    render(<Knowledge openBoard={vi.fn()} goHome={vi.fn()} />)
    expect(await screen.findByText('Nothing matches.')).toBeTruthy()
    load.mockImplementation(async (filters) => ({ data: data(library), filters }))
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }))
    await waitFor(() => expect(load).toHaveBeenLastCalledWith(NO_FILTERS))
  })

  it('shows a load that never landed as an error with Try again', async () => {
    load.mockRejectedValueOnce(new Error('store locked'))
    render(<Knowledge openBoard={vi.fn()} goHome={vi.fn()} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Notes and documents could not be read.')
    expect(alert.textContent).toContain('store locked')
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('table', { name: 'Everything' })).toBeTruthy()
  })

  it('keeps the list and shows the error when a later load fails', async () => {
    await show()
    load.mockRejectedValueOnce(new Error('disk full'))
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Filters' })).getByRole('button', { name: /Notes/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('disk full')
    expect(screen.getByRole('table')).toBeTruthy()
  })

  it('places the previewed item on a board it is not on yet, and says so', async () => {
    const place = vi.mocked(placeContent)
    place.mockResolvedValue({ board_id: 'b3', node_id: 'n9', content_id: 'd1' })
    await show()
    fireEvent.click(screen.getByRole('button', { name: /Posting rules/ }))
    const preview = screen.getByRole('complementary', { name: 'Preview' })
    const select = within(preview).getByRole('combobox', { name: 'Place on a board…' })
    const options = within(select).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['Roadmap'])
    fireEvent.click(within(preview).getByRole('button', { name: 'Place' }))
    await waitFor(() => expect(place).toHaveBeenCalledWith('b3', 'd1'))
    expect((await screen.findByRole('status')).textContent).toBe('Placed on Roadmap')
  })

  it('offers no placement when the item already sits on every active board', async () => {
    load.mockImplementation(async (filters) => ({
      data: data([{ ...posting, placements: [...posting.placements, { board_id: 'b3', node_id: 'n3' }] }]),
      filters,
    }))
    await show()
    fireEvent.click(screen.getByRole('button', { name: /Posting rules/ }))
    expect(screen.queryByRole('button', { name: 'Place' })).toBeNull()
  })
})
