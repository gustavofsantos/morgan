import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { invoke } from '@tauri-apps/api/core'
import { BoardScreen } from './BoardScreen'
import type { HistoryEntry } from './core'
import { READ_ONLY_MESSAGE } from './openBoard'
import { openBoardVersion } from './scene/boardScene'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

const BOARD = '0198c1a2-0000-7000-8000-0000000000aa'
const entry = (seq: number, name: string, summary: string): HistoryEntry => ({
  batchId: `batch-${seq}`, seqFirst: seq, seqLast: seq, ts: Date.now() - (20 - seq) * 60_000,
  writer: { kind: name === 'You' ? 'person' : 'agent', name, sessionId: null, turn: null }, summary, ops: 1,
})
const ENTRIES = [entry(9, 'You', 'moved 12 items'), entry(5, 'Librarian', 'added 4 shapes')]

const invokeMock = vi.mocked(invoke)
function fakeCore(command: string, args?: Record<string, unknown>) {
  if (command === 'board_history') return { entries: ENTRIES, nextBefore: null }
  if (command === 'open_board_records') return { boardId: BOARD, records: { [BOARD]: { type: 'board', title: `Summer sale at ${String(args?.atSeq)}` } }, contents: {}, cursor: 20 }
  if (command === 'restore_board_version') return { seqFirst: 12, seqLast: 12 }
  return undefined
}

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
  invokeMock.mockImplementation(async (command, args) => fakeCore(command, args as Record<string, unknown>))
})
afterEach(() => {
  cleanup()
  invokeMock.mockReset()
})

const main = () => screen.getByRole('main')
const openHistory = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'History' }))
  const dialog = await screen.findByRole('dialog', { name: 'Board history' })
  await within(dialog).findByText('You moved 12 items')
  return dialog
}

describe('BoardScreen history', () => {
  it('lists batches by day with writer and summary', async () => {
    render(<BoardScreen board={testBoard({ id: BOARD, title: 'Summer sale launch' })} />)
    const dialog = await openHistory()
    expect(within(dialog).getByText('Today')).toBeTruthy()
    expect(within(dialog).getByText('Librarian added 4 shapes')).toBeTruthy()
    expect(dialog.textContent).toContain('Text inside documents and notes stays as it is now.')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows a version read-only with a banner, and goes back to now', async () => {
    render(<BoardScreen board={testBoard({ id: BOARD, title: 'Summer sale launch' })} />)
    const dialog = await openHistory()
    fireEvent.click(within(dialog).getByText('Librarian added 4 shapes'))
    expect(await screen.findByText(/^Viewing Today \d\d:\d\d$/)).toBeTruthy()
    expect(main().getAttribute('aria-label')).toBe('Summer sale at 5')
    expect(main().hasAttribute('data-readonly')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Removed' })).toBeNull()
    expect(invokeMock).toHaveBeenCalledWith('open_board_records', { boardId: BOARD, atSeq: 5 })
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Librarian added 4 shapes/ }).getAttribute('aria-current')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Back to now' }))
    await waitFor(() => expect(main().getAttribute('aria-label')).toBe('Summer sale launch'))
    expect(main().hasAttribute('data-readonly')).toBe(false)
    expect(screen.getByRole('button', { name: 'Removed' })).toBeTruthy()
  })

  it('restores a version and undoes the restore', async () => {
    render(<BoardScreen board={testBoard({ id: BOARD, title: 'Summer sale launch' })} />)
    const dialog = await openHistory()
    fireEvent.click(within(dialog).getByText('You moved 12 items'))
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }))
    expect(await screen.findByText('Version restored.')).toBeTruthy()
    expect(invokeMock).toHaveBeenCalledWith('restore_board_version', { boardId: BOARD, atSeq: 9 })
    expect(main().hasAttribute('data-readonly')).toBe(false)

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo restore' })) })
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('restore_board_version', { boardId: BOARD, atSeq: 11 }))
    await waitFor(() => expect(screen.queryByText('Version restored.')).toBeNull())
  })

  it('says when a board has no history and shows an error', async () => {
    invokeMock.mockImplementation(async (command) => (command === 'board_history' ? { entries: [], nextBefore: null } : undefined))
    render(<BoardScreen board={testBoard({ id: BOARD })} />)
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(await screen.findByText('No history yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    invokeMock.mockImplementation(async () => { throw new Error('store locked') })
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect((await screen.findByRole('alert')).textContent).toBe('store locked')
  })

  it('pages older entries', async () => {
    invokeMock.mockImplementation(async (command, args) => {
      if (command !== 'board_history') return undefined
      const before = (args as { before: number | null }).before
      return before === null ? { entries: [ENTRIES[0]], nextBefore: 9 } : { entries: [ENTRIES[1]], nextBefore: null }
    })
    render(<BoardScreen board={testBoard({ id: BOARD })} />)
    const dialog = await openHistory()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Older' }))
    expect(await within(dialog).findByText('Librarian added 4 shapes')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Older' })).toBeNull()
  })
})

describe('a version of a board', () => {
  it('refuses every board edit and saves nothing', async () => {
    invokeMock.mockImplementation(async (command, args) => fakeCore(command, args as Record<string, unknown>))
    const version = await openBoardVersion(BOARD, 5)
    version.scene.applyLocal([{ recordId: 's1', recordType: 'shape', set: { x: 0, y: 0, w: 10, h: 10 } }])
    await waitFor(() => expect(version.rejections.get()).toBe(READ_ONLY_MESSAGE))
    expect(version.scene.get('s1')?.fields.x).toBeUndefined()
    await version.saves.saveContents()
    expect(invokeMock).not.toHaveBeenCalledWith('write_board_ops', expect.anything())
    expect(invokeMock).not.toHaveBeenCalledWith('save_changes', expect.anything())
  })
})
