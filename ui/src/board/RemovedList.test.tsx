import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemovedList } from './RemovedList'

const invokeCore = vi.fn()
vi.mock('../transport', () => ({ invokeCore: (...args: unknown[]) => invokeCore(...args) }))

afterEach(() => {
  cleanup()
  invokeCore.mockReset()
})

describe('RemovedList', () => {
  it('lists removed notes and documents and restores one', async () => {
    let removed = [
      { node_id: 'n1', content_id: 'c1', kind: 'postit', title: 'call the courier', removed_at: 2 },
      { node_id: 'n2', content_id: 'c2', kind: 'doc', title: ' ', removed_at: 1 },
    ]
    invokeCore.mockImplementation(async (command: string) => {
      if (command === 'removed_items') return removed
      if (command === 'restore_node') removed = removed.slice(1)
      return undefined
    })
    render(<RemovedList boardId="b1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Removed' }))
    const dialog = await screen.findByRole('dialog', { name: 'Removed from this board' })
    await waitFor(() => expect(dialog.textContent).toContain('call the courier'))
    expect(dialog.textContent).toContain('Untitled document')

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Restore' })[0])
    await waitFor(() => expect(dialog.textContent).not.toContain('call the courier'))
    expect(invokeCore).toHaveBeenCalledWith('restore_node', { boardId: 'b1', nodeId: 'n1' })

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says when nothing was removed, and shows an error', async () => {
    invokeCore.mockResolvedValueOnce([])
    render(<RemovedList boardId="b1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Removed' }))
    expect(await screen.findByText('Nothing removed.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Removed' }))

    invokeCore.mockRejectedValueOnce(new Error('store locked'))
    fireEvent.click(screen.getByRole('button', { name: 'Removed' }))
    expect((await screen.findByRole('alert')).textContent).toBe('store locked')
  })
})
