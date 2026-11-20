import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import App from './App'
import { toBase64 } from './board/base64'
import { scalar, type BoardDoc } from './board/model'

const tauri = vi.hoisted(() => ({ inside: true, invoke: vi.fn() }))
vi.mock('./board/automerge', () => import('./test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, isTauri: () => tauri.inside }))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
beforeEach(() => {
  tauri.inside = true
  tauri.invoke.mockReset()
  Element.prototype.setPointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function snapshot() {
  const board = A.from<BoardDoc>({ meta: { title: scalar('Loaded board') }, nodes: {}, connections: {} })
  return { boardId: 'b1', board: toBase64(A.save(board)), contents: {}, cursor: 3 }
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
      if (command === 'poll_board_changes') return { cursor: 4, docs: [] }
      return undefined
    })
    render(<App />)
    await screen.findByText('Loaded board')
    // Saving: place a post-it with the keyboard and click.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    screen.getByRole('main').click()
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('save_changes', expect.anything()), { timeout: 2000 })
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('poll_board_changes', { boardId: 'b1', cursor: 3 }), { timeout: 2000 })
  })

  it('shows a calm notice while a save keeps failing', async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === 'open_default_board') return snapshot()
      if (command === 'save_changes') throw new Error('locked')
      return { cursor: 3, docs: [] }
    })
    render(<App />)
    await screen.findByText('Loaded board')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    screen.getByRole('main').click()
    expect(await screen.findByText(/Not saved yet/, {}, { timeout: 2000 })).toBeTruthy()
  })
})
