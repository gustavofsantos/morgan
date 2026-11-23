import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import App from './App'
import { settingsState } from './settings/fixtures'

const tauri = vi.hoisted(() => ({ inside: true, invoke: vi.fn() }))
vi.mock('./board/automerge', () => import('./test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, isTauri: () => tauri.inside }))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

/** A click on the board with a creation tool: the place tool places on release. */
function placeClick() {
  const board = screen.getByRole('main')
  fireEvent.pointerDown(board, { pointerId: 1, button: 0 })
  fireEvent.pointerUp(board, { pointerId: 1, button: 0 })
}
beforeEach(() => {
  tauri.inside = true
  tauri.invoke.mockReset()
  Element.prototype.setPointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The board's records as `open_board_records` (and `open_default_board`) return them. */
function snapshot() {
  return { boardId: 'b1', records: { b1: { type: 'board', title: 'Loaded board' } }, contents: {}, cursor: 3 }
}

describe('App', () => {
  it('explains how to start the app when opened in a plain browser', () => {
    tauri.inside = false
    render(<App />)
    expect(screen.getByText('Board could not open')).toBeTruthy()
    expect(screen.getByText(/pnpm dev/)).toBeTruthy()
    expect(tauri.invoke).not.toHaveBeenCalled()
  })

  it('paints a quiet shell, with no spinner, while the board loads', () => {
    tauri.invoke.mockReturnValue(new Promise(() => undefined))
    render(<App />)
    expect(screen.getByRole('main', { name: 'Opening board' }).getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('shows the error when the board fails to load', async () => {
    tauri.invoke.mockRejectedValue(new Error('disk gone'))
    render(<App />)
    expect(await screen.findByText(/disk gone/)).toBeTruthy()
  })

  it('opens the board, saves local changes, and polls for changes from the MCP server', async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === 'open_default_board') return snapshot()
      if (command === 'poll_board_changes') return { cursor: 4, docs: [], ops: [] }
      return undefined
    })
    render(<App />)
    await screen.findByText('Loaded board')
    // Saving: place a post-it with the keyboard and click. Its content is saved before the batch that places it.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    placeClick()
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('write_board_ops', expect.objectContaining({ boardId: 'b1' })), { timeout: 2000 })
    const commands = tauri.invoke.mock.calls.map(([command]) => command as string)
    expect(commands.indexOf('save_changes')).toBeGreaterThanOrEqual(0)
    expect(commands.indexOf('save_changes')).toBeLessThan(commands.indexOf('write_board_ops'))
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('poll_board_changes', { boardId: 'b1', cursor: 3 }), { timeout: 2000 })
  })

  it('shows a calm notice while a save keeps failing', async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === 'open_default_board') return snapshot()
      if (command === 'save_changes') throw new Error('locked')
      return { cursor: 3, docs: [], ops: [] }
    })
    render(<App />)
    await screen.findByText('Loaded board')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    placeClick()
    expect(await screen.findByText(/Not saved yet/, {}, { timeout: 2000 })).toBeTruthy()
  })

  describe('settings', () => {
    const opened = (settings = settingsState(), polled: unknown = null) =>
      tauri.invoke.mockImplementation(async (command: string) => {
        if (command === 'open_default_board') return snapshot()
        if (command === 'poll_board_changes') return { cursor: 3, docs: [], ops: [] }
        if (command === 'read_settings') return settings
        if (command === 'poll_settings') return polled
        return undefined
      })

    it('opens with Ctrl+, even from a text field, and closes with Escape', async () => {
      opened()
      render(<App />)
      await screen.findByText('Loaded board')
      await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('read_settings', {}))
      const field = document.body.appendChild(document.createElement('input'))
      field.focus()
      fireEvent.keyDown(field, { key: ',', ctrlKey: true })
      expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy()
      fireEvent.keyDown(screen.getByRole('switch'), { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      fireEvent.keyDown(field, { key: ',', metaKey: true })
      expect(await screen.findByRole('dialog')).toBeTruthy()
      field.remove()
    })

    it('draws no dot grid while the file turns it off', async () => {
      opened(settingsState({ settings: { data_dir: null, canvas: { grid: false } } }))
      render(<App />)
      await screen.findByText('Loaded board')
      await waitFor(() => expect(screen.getByRole('main').dataset.grid).toBe('off'))
    })

    it('saves a switch change through the core', async () => {
      opened()
      render(<App />)
      await screen.findByText('Loaded board')
      await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('read_settings', {}))
      fireEvent.keyDown(window, { key: ',', ctrlKey: true })
      fireEvent.click(await screen.findByRole('switch'))
      await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('update_settings', { update: { canvas_grid: false } }))
    })

    it('applies a hand edit of the file while the app is open', async () => {
      opened(settingsState(), settingsState({ settings: { data_dir: null, canvas: { grid: false } }, revision: 'r2' }))
      render(<App />)
      await screen.findByText('Loaded board')
      await waitFor(() => expect(screen.getByRole('main').dataset.grid).toBe('off'), { timeout: 3000 })
      expect(tauri.invoke).toHaveBeenCalledWith('poll_settings', { revision: 'r1' })
      await act(async () => undefined)
    })
  })

  describe('whiteboards', () => {
    const listed = [{ board_id: 'b1', title: 'Loaded board', pinned: false, archived_at: null, node_count: 0, updated_at: Date.now() }]
    const opened = () =>
      tauri.invoke.mockImplementation(async (command: string) => {
        if (command === 'open_default_board') return snapshot()
        if (command === 'open_board_records') return snapshot()
        if (command === 'poll_board_changes') return { cursor: 3, docs: [], ops: [] }
        if (command === 'list_boards') return listed
        if (command === 'tags_tree') return []
        if (command === 'untagged_items') return []
        if (command === 'latest_change_seq') return 3
        return undefined
      })

    it('goes to Whiteboards from the crumb, and back to the board from a row', async () => {
      opened()
      render(<App />)
      await screen.findByText('Loaded board')
      fireEvent.click(screen.getByRole('button', { name: 'Whiteboards' }))
      expect(await screen.findByRole('heading', { name: 'All whiteboards' })).toBeTruthy()
      fireEvent.click(await screen.findByRole('button', { name: /^Loaded board/ }))
      await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('open_board_records', { boardId: 'b1' }))
      expect(await screen.findByText('Loaded board')).toBeTruthy()
      expect(screen.queryByRole('heading', { name: 'All whiteboards' })).toBeNull()
    })

    it('goes to Whiteboards with Ctrl+Shift+H', async () => {
      opened()
      render(<App />)
      await screen.findByText('Loaded board')
      fireEvent.keyDown(window, { key: 'H', ctrlKey: true, shiftKey: true })
      expect(await screen.findByRole('heading', { name: 'All whiteboards' })).toBeTruthy()
    })
  })
})
