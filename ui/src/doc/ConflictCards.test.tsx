import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlockConflict } from '../session/changesCore'
import { ConflictCards } from './ConflictCards'
import type { ConflictApi } from './conflicts'

afterEach(cleanup)

const conflict = (over: Partial<BlockConflict> = {}): BlockConflict => ({
  id: 'b1@abc', doc_id: 'doc-1', block_id: 'b1', session_id: 's1', writer: 'Ledger retry',
  before: 'Order stock', agent: 'Order 40 units', person: 'Order stock now', current: 'Order 40 units', detected_at: 1, ...over,
})

function shown(list: BlockConflict[], over: Partial<ConflictApi> = {}) {
  let current = list
  const api: ConflictApi = {
    read: vi.fn(async () => current),
    keepBoth: vi.fn(async () => { current = [] }),
    dismiss: vi.fn(async () => { current = [] }),
    send: vi.fn(async () => null),
    ...over,
  }
  render(<ConflictCards docId="doc-1" api={api} intervalMs={10} />)
  return api
}

describe('conflict cards', () => {
  it('shows nothing while a document has no conflict', async () => {
    const api = shown([])
    await waitFor(() => expect(api.read).toHaveBeenCalled())
    expect(screen.queryByText(/Two patches/)).toBeNull()
  })

  it('shows the card with its three actions and does not take focus', async () => {
    shown([conflict()])
    const card = await screen.findByRole('region', { name: /Conflict: Order 40 units/ })
    expect(within(card).getByText('Two patches on this block within 40 s')).toBeTruthy()
    expect(within(card).getByText(/You and Ledger retry both changed/)).toBeTruthy()
    for (const name of ['Compare', 'Keep both', 'Ask to merge']) expect(within(card).getByRole('button', { name })).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
  })

  it('compares the four versions and closes them again', async () => {
    shown([conflict()])
    const compare = await screen.findByRole('button', { name: 'Compare' })
    expect(compare.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(compare)
    expect(compare.getAttribute('aria-expanded')).toBe('true')
    for (const label of ['Before', "Ledger retry's version", 'Your version', 'Now']) expect(screen.getByText(label)).toBeTruthy()
    expect(screen.getByText('Order stock now')).toBeTruthy()
    fireEvent.click(compare)
    expect(screen.queryByText('Your version')).toBeNull()
  })

  it('keeps both and the card goes', async () => {
    const api = shown([conflict()])
    fireEvent.click(await screen.findByRole('button', { name: 'Keep both' }))
    await waitFor(() => expect(screen.queryByText(/Two patches/)).toBeNull())
    expect(api.keepBoth).toHaveBeenCalledWith('doc-1', 'b1@abc')
  })

  it('asks the agent to merge through its session', async () => {
    const api = shown([conflict()])
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to merge' }))
    await waitFor(() => expect(api.send).toHaveBeenCalled())
    expect(vi.mocked(api.send).mock.calls[0]?.[0]).toBe('s1')
  })

  it('cannot ask an agent that has no session, and says why', async () => {
    shown([conflict({ session_id: null, writer: 'Agent' })])
    const ask = await screen.findByRole('button', { name: 'Ask to merge' })
    expect((ask as HTMLButtonElement).disabled).toBe(true)
    expect(ask.getAttribute('title')).toBe('Agent has no session to ask')
  })

  it('dismisses a card, and says so when keeping both fails', async () => {
    shown([conflict()], { keepBoth: vi.fn(async () => { throw new Error('the block is gone') }) })
    fireEvent.click(await screen.findByRole('button', { name: 'Keep both' }))
    expect((await screen.findByRole('alert')).textContent).toBe('the block is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByText(/Two patches/)).toBeNull())
  })
})
