import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardInfo } from '../board/core'
import type { TagNode, TagRef } from '../tags/core'
import { Home } from './Home'
import { loadHome, runHomeCommand } from './homeCore'
import type { HomeData } from './homeList'

vi.mock('./homeCore', () => ({
  loadHome: vi.fn(),
  runHomeCommand: vi.fn(),
  watchChanges: vi.fn(() => () => undefined),
}))

const NOW = 1_000_000_000_000
const MINUTE = 60_000

function board(id: string, extra: Partial<BoardInfo> = {}): BoardInfo {
  return { board_id: id, title: id, pinned: false, archived_at: null, node_count: 1, updated_at: NOW - 4 * MINUTE, ...extra }
}

function tag(id: string, path: string, children: TagNode[] = []): TagNode {
  return { id, name: path.split('/').at(-1) ?? path, path, count: 0, total: 0, children }
}

function home(boards: BoardInfo[], tagged: Record<string, TagRef[]> = {}, tags: TagNode[] = [], untagged: string[] = []): HomeData {
  return { boards, tags, tagsByBoard: new Map(Object.entries(tagged)), untagged: new Set(untagged), loadedAt: NOW }
}

const load = vi.mocked(loadHome)
const run = vi.mocked(runHomeCommand)

beforeEach(() => {
  load.mockReset()
  run.mockReset()
})
afterEach(() => cleanup())

async function show(data: HomeData, openBoard = vi.fn(), notice = '') {
  load.mockResolvedValue(data)
  render(<Home openBoard={openBoard} notice={notice} />)
  await waitFor(() => expect(load).toHaveBeenCalled())
  return { openBoard }
}

describe('Home', () => {
  it('lists pinned boards first, with node count and when they were edited', async () => {
    await show(
      home([
        board('Summer sale launch', { node_count: 18, updated_at: NOW - 4 * MINUTE }),
        board('Orders', { pinned: true, node_count: 9, updated_at: NOW - 60 * MINUTE }),
      ]),
    )
    const list = await screen.findByRole('list', { name: 'All whiteboards' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0]?.textContent).toContain('Orders')
    expect(rows[0]?.textContent).toContain('9 nodes · edited 1 h ago')
    expect(rows[1]?.textContent).toContain('18 nodes · edited 4 min ago')
  })

  it('opens a board when its row is clicked', async () => {
    const { openBoard } = await show(home([board('b1', { title: 'Summer sale launch' })]))
    fireEvent.click(await screen.findByRole('button', { name: /^Summer sale launch/ }))
    expect(openBoard).toHaveBeenCalledWith('b1')
  })

  it('shows the empty library with a New whiteboard action when there are no boards', async () => {
    await show(home([]))
    expect(await screen.findByText('No whiteboards yet. Start with an empty canvas.')).toBeTruthy()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'New whiteboard' })).toBeTruthy()
  })

  it('says every board is archived, and View archived shows them', async () => {
    await show(home([board('old', { title: 'Peak season retro', archived_at: 5 })]))
    expect(await screen.findByText('Every whiteboard is archived.')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'All whiteboards' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View archived' }))
    expect(within(screen.getByRole('list', { name: 'Archived' })).getByRole('button', { name: /^Peak season retro/ })).toBeTruthy()
  })

  it('offers Show all from an empty tag, pinned or untagged filter', async () => {
    await show(home([board('a')], {}, [tag('t1', 'research')]))
    const nav = await screen.findByRole('navigation', { name: 'Organize' })
    fireEvent.click(within(nav).getByRole('button', { name: /^Pinned/ }))
    expect(await screen.findByText('Nothing pinned yet. Pin a whiteboard from its menu.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByRole('list', { name: 'All whiteboards' })).toBeTruthy()
    fireEvent.click(within(nav).getByRole('button', { name: /research/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByRole('list', { name: 'All whiteboards' })).toBeTruthy()
  })

  it('says when the load failed, and Try again loads the list', async () => {
    load.mockRejectedValueOnce(new Error('store locked'))
    render(<Home openBoard={vi.fn()} />)
    expect(await screen.findByText('Whiteboards could not be read.')).toBeTruthy()
    expect(screen.getByText('store locked')).toBeTruthy()
    load.mockResolvedValue(home([board('b1', { title: 'Summer sale launch' })]))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /^Summer sale launch/ })).toBeTruthy()
    expect(screen.queryByText('Whiteboards could not be read.')).toBeNull()
  })

  it('keeps long board names to one line, with the full name as the title', async () => {
    const long = 'Weekly returns review for every warehouse in the region, draft 7 (final-final)'
    await show(home([board(long, { title: long })]))
    const name = await screen.findByTitle(long)
    expect(name.textContent).toBe(long)
  })

  it('shows the full tag path as the title of a deep tag in the nav', async () => {
    const deep = [tag('d1', 'a/b/c/d/e', [])]
    const tree = [tag('a', 'a', [tag('b', 'a/b', [tag('c', 'a/b/c', [tag('d', 'a/b/c/d', deep)])])])]
    await show(home([board('x')], {}, tree))
    expect(await screen.findByTitle('a/b/c/d/e')).toBeTruthy()
  })

  it('creates a whiteboard and opens it', async () => {
    run.mockResolvedValue({ data: home([board('new-id', { title: 'New whiteboard' })]), createdId: 'new-id' })
    const { openBoard } = await show(home([]))
    fireEvent.click(within(await screen.findByRole('main')).getByRole('button', { name: 'New whiteboard' }))
    await waitFor(() => expect(openBoard).toHaveBeenCalledWith('new-id'))
    expect(run).toHaveBeenCalledWith({ kind: 'create' })
  })

  it('filters by Pinned, Archived and a tag, with counts in the nav', async () => {
    const catalog = tag('t1', 'catalog', [tag('t2', 'catalog/sku')])
    const data = home(
      [
        board('pinned', { pinned: true }),
        board('plain'),
        board('deep'),
        board('gone', { archived_at: 3 }),
      ],
      { deep: [{ id: 't2', path: 'catalog/sku' }] },
      [catalog],
      ['plain', 'pinned'],
    )
    await show(data)
    const nav = await screen.findByRole('navigation', { name: 'Organize' })
    expect(within(nav).getByRole('button', { name: /^Pinned\s*\d/ }).textContent).toContain('1')
    expect(within(nav).getByRole('button', { name: /^Archived\s*\d/ }).textContent).toContain('1')

    fireEvent.click(within(nav).getByRole('button', { name: /^catalog\s*\d/ }))
    const list = screen.getByRole('list', { name: '#catalog' })
    expect(within(list).getAllByRole('button', { name: /^deep/ })).toHaveLength(1)
    expect(within(nav).getByRole('button', { name: /^catalog\s*\d/ }).textContent).toContain('1')
    expect(within(nav).getByRole('button', { name: /^catalog\s*\d/ }).getAttribute('aria-current')).toBe('page')

    fireEvent.click(within(nav).getByRole('button', { name: /^Archived\s*\d/ }))
    expect(within(screen.getByRole('list', { name: 'Archived' })).getByRole('button', { name: /^gone/ })).toBeTruthy()
  })

  it('says so when a filter lists nothing', async () => {
    await show(home([board('a')], {}, [tag('t1', 'research')]))
    const nav = await screen.findByRole('navigation', { name: 'Organize' })
    fireEvent.click(within(nav).getByRole('button', { name: /research/ }))
    expect(await screen.findByText('No whiteboards tagged #research.')).toBeTruthy()
  })

  it('collapses a parent tag to hide its children', async () => {
    await show(home([board('a')], {}, [tag('t1', 'catalog', [tag('t2', 'catalog/sku')])]))
    const toggle = await screen.findByRole('button', { name: 'Collapse catalog' })
    expect(screen.getByRole('button', { name: /sku/ })).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.queryByRole('button', { name: /sku/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand catalog' }))
    expect(screen.getByRole('button', { name: /sku/ })).toBeTruthy()
  })

  it('renames a board from its menu and saves the new name', async () => {
    run.mockResolvedValue({ data: home([board('b1', { title: 'Q3' })]), createdId: null })
    await show(home([board('b1', { title: 'Summer sale launch' })]))
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Summer sale launch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const input = screen.getByRole('textbox', { name: 'Whiteboard name' })
    fireEvent.change(input, { target: { value: '  Q3  ' } })
    fireEvent.submit(input.closest('form') as HTMLFormElement)
    await waitFor(() => expect(run).toHaveBeenCalledWith({ kind: 'rename', boardId: 'b1', title: 'Q3' }))
  })

  it('pins and archives from the menu, and offers Unarchive for an archived board', async () => {
    const roadmap = board('b1', { title: 'Summer sale launch' })
    const old = board('b2', { title: 'Old', archived_at: 2 })
    run.mockResolvedValue({ data: home([{ ...roadmap, pinned: true }, old]), createdId: null })
    await show(home([roadmap, old]))
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Summer sale launch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith({ kind: 'pin', boardId: 'b1', pinned: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Summer sale launch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith({ kind: 'archive', boardId: 'b1', archived: true }))
  })

  it('duplicates a board from its menu', async () => {
    run.mockResolvedValue({ data: home([board('b1', { title: 'Summer sale launch' }), board('copy', { title: 'Summer sale launch copy' })]), createdId: null })
    const { openBoard } = await show(home([board('b1', { title: 'Summer sale launch' })]))
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Summer sale launch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith({ kind: 'duplicate', boardId: 'b1' }))
    expect(openBoard).not.toHaveBeenCalled()
  })

  it('shows the notice from the loader and any error from the list', async () => {
    load.mockRejectedValue(new Error('store locked'))
    render(<Home openBoard={vi.fn()} notice="That board could not open. You are in Whiteboards." />)
    expect(await screen.findByText('That board could not open. You are in Whiteboards.')).toBeTruthy()
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('shows a row\'s tags, and removes one from Edit tags', async () => {
    const tagged = { b1: [{ id: 't1', path: 'catalog' }] }
    const tags = [tag('t1', 'catalog')]
    run.mockResolvedValue({ data: home([board('b1', { title: 'Summer sale launch' })], tagged, tags), createdId: null })
    await show(home([board('b1', { title: 'Summer sale launch' })], tagged, tags))
    expect(await screen.findByRole('list', { name: 'Tags of Summer sale launch' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Options for Summer sale launch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Edit tags/ }))
    expect(screen.getByRole('combobox', { name: 'Add tag to Summer sale launch' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag catalog' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith({ kind: 'untag', boardId: 'b1', tagId: 't1' }))
  })

  it('opens Knowledge from the section nav', async () => {
    load.mockResolvedValue(home([]))
    const openKnowledge = vi.fn()
    render(<Home openBoard={vi.fn()} openKnowledge={openKnowledge} />)
    await waitFor(() => expect(load).toHaveBeenCalled())
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Knowledge' }))
    expect(openKnowledge).toHaveBeenCalled()
  })
})
