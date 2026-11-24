// "New terminal" on the board (#182) and removing one (#186): the Terminal tool and the board's right-click menu ask for the
// folder (the last terminal's), create the row in the core and place a terminal node there.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { invoke } from '@tauri-apps/api/core'
import { Board } from './Board'
import type { OpenBoard } from './openBoard'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

const STOREFRONT = '/home/jun/code/storefront'

beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'terminal_defaults') return { folder: STOREFRONT }
    if (command === 'create_terminal') {
      const { folder } = args as { folder: string }
      if (!folder.startsWith('/home/jun')) throw new Error(`${folder} is not a folder on this machine`)
      return { id: 'terminal-1', folder, title: 'storefront', cols: 80, rows: 24, state: 'new' }
    }
    return undefined
  })
})

const nodesOf = (board: OpenBoard) => board.view.getSnapshot().nodes
const main = () => screen.getByRole('main')

function clickCanvas(x: number, y: number) {
  const at = { pointerId: 9, button: 0, clientX: x, clientY: y }
  act(() => { fireEvent.pointerDown(main(), at) })
  act(() => { fireEvent.pointerUp(main(), at) })
  act(() => { fireEvent.click(main(), at) })
}

async function folderInput() {
  const input = await screen.findByRole('textbox', { name: 'Folder' })
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(STOREFRONT))
  return input as HTMLInputElement
}

describe('new terminal', () => {
  it('places a terminal with the Terminal tool once its folder is chosen', async () => {
    const board = testBoard({ title: 'Checkout redesign' })
    const { container } = render(<Board board={board} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Terminal' })) })
    clickCanvas(200, 200)
    expect(nodesOf(board)).toHaveLength(0)
    expect(screen.getByRole('dialog', { name: 'New terminal' })).toBeTruthy()
    await folderInput()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create' })) })
    await waitFor(() => expect(nodesOf(board)).toHaveLength(1))
    const [node] = nodesOf(board)
    expect(node).toMatchObject({ kind: 'terminal', contentId: 'terminal-1', w: 656, h: 424 })
    expect(invoke).toHaveBeenCalledWith('create_terminal', { folder: STOREFRONT, cols: 80, rows: 24 })
    expect(board.replicas.snapshot().contents.size).toBe(0)
    expect(screen.queryByRole('dialog')).toBeNull()
    const element = container.querySelector(`[data-node-id="${node.id}"]`)
    expect(element?.getAttribute('aria-label')).toBe('Terminal')
    expect(element?.hasAttribute('data-selected')).toBe(true)
  })

  it('offers New terminal when the open canvas is right-clicked, and places it there', async () => {
    const board = testBoard({ title: 'Checkout redesign' })
    render(<Board board={board} />)
    act(() => { fireEvent.contextMenu(main(), { clientX: 320, clientY: 240 }) })
    const menu = screen.getByRole('menu', { name: 'Board actions' })
    expect(menu.textContent).toBe('New todo listNew terminal')
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'New terminal' })) })
    const input = await folderInput()
    fireEvent.change(input, { target: { value: '/home/jun/code/lumen-api' } })
    await act(async () => { fireEvent.submit(input.closest('form')!) })
    await waitFor(() => expect(nodesOf(board)).toHaveLength(1))
    expect(invoke).toHaveBeenCalledWith('create_terminal', { folder: '/home/jun/code/lumen-api', cols: 80, rows: 24 })
  })

  it('keeps the dialog open with the reason when the folder is refused, and Escape places nothing', async () => {
    const board = testBoard()
    render(<Board board={board} />)
    act(() => { fireEvent.contextMenu(main(), { clientX: 320, clientY: 240 }) })
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'New terminal' })) })
    const input = await folderInput()
    fireEvent.change(input, { target: { value: '/srv/elsewhere' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create' })) })
    expect((await screen.findByRole('alert')).textContent).toContain('/srv/elsewhere is not a folder')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    act(() => { fireEvent.keyDown(input, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { fireEvent.contextMenu(main(), { clientX: 320, clientY: 240 }) })
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'New terminal' })) })
    await folderInput()
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(nodesOf(board)).toHaveLength(0)
  })

  it('shows a terminal node with Enter, Expand and Remove in its menu', () => {
    const board = testBoard({
      records: { t1: { type: 'node', kind: 'terminal', content_id: 'terminal-1', x: 0, y: 0, w: 656, h: 424, mode: 'minimized', z: 'a0' } },
    })
    const { container } = render(<Board board={board} />)
    const element = container.querySelector('[data-node-id="t1"]')!
    expect(element.getAttribute('aria-label')).toBe('Terminal')
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 2, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 2, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.contextMenu(element, { clientX: 120, clientY: 120 }) })
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([expect.stringMatching(/^Enter terminal/), expect.stringMatching(/^Expand/), expect.stringMatching(/^Remove from board/)])
  })

  it('asks before removing a terminal that runs a program, then removes it, stops it, and Undo brings it back', async () => {
    const board = testBoard({
      records: { t1: { type: 'node', kind: 'terminal', content_id: 'terminal-1', x: 0, y: 0, w: 656, h: 424, mode: 'minimized', z: 'a0' } },
    })
    const calls = vi.mocked(invoke)
    calls.mockImplementation(async (command) => {
      if (command === 'terminal_programs') return [{ id: 'terminal-1', title: 'storefront', program: 'claude' }]
      if (command === 'terminal_stop') return { id: 'terminal-1', state: 'exited' }
      return undefined
    })
    const { container } = render(<Board board={board} />)
    const element = container.querySelector('[data-node-id="t1"]')!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.keyDown(window, { key: 'Delete' }) })
    const dialog = await screen.findByRole('dialog', { name: 'Stop claude and remove the terminal?' })
    expect(nodesOf(board)).toHaveLength(1)
    expect(calls).toHaveBeenCalledWith('terminal_programs', { terminalIds: ['terminal-1'] })
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Stop and remove' })) })
    expect(dialog.isConnected).toBe(false)
    expect(nodesOf(board)).toHaveLength(0)
    expect(calls).toHaveBeenCalledWith('terminal_stop', { terminalId: 'terminal-1' })
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })) })
    expect(nodesOf(board)).toHaveLength(1)
  })

  it('removes a terminal at its prompt without asking', async () => {
    const board = testBoard({
      records: { t1: { type: 'node', kind: 'terminal', content_id: 'terminal-1', x: 0, y: 0, w: 656, h: 424, mode: 'minimized', z: 'a0' } },
    })
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'terminal_programs' ? [] : undefined))
    const { container } = render(<Board board={board} />)
    const element = container.querySelector('[data-node-id="t1"]')!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.keyDown(window, { key: 'Delete' }) })
    await waitFor(() => expect(nodesOf(board)).toHaveLength(0))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(invoke).toHaveBeenCalledWith('terminal_stop', { terminalId: 'terminal-1' })
  })
})
