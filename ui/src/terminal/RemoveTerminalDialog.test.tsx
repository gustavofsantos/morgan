import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { RemoveTerminalDialog } from './RemoveTerminalDialog'
import { removeTerminalMachine } from './removeTerminal'

afterEach(cleanup)

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

async function asked() {
  const programs = vi.fn(() => Promise.resolve([{ id: 'terminal-storefront', title: 'storefront', program: 'claude' }]))
  const actor = createActor(removeTerminalMachine, { input: { calls: { programs, stop: vi.fn(() => Promise.resolve()) } } }).start()
  const removed = vi.fn()
  actor.on('remove', removed)
  render(<RemoveTerminalDialog actor={actor} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => actor.send({ type: 'REMOVE', removal: { nodeIds: ['node-terminal'], connectionIds: [] }, terminals: ['terminal-storefront'] }))
  await flush()
  return { actor, removed }
}

describe('the remove terminal question', () => {
  it('names the program, and Stop and remove goes ahead', async () => {
    const { removed } = await asked()
    expect(screen.getByRole('heading', { name: 'Stop claude and remove the terminal?' })).toBeTruthy()
    expect(screen.getByRole('listitem').textContent).toBe('claude in storefront')
    fireEvent.click(screen.getByRole('button', { name: 'Stop and remove' }))
    expect(removed).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes on Cancel or Escape without removing, and keeps board keys out', async () => {
    const { removed } = await asked()
    const onWindow = vi.fn()
    window.addEventListener('keydown', onWindow)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Delete' })
    expect(onWindow).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    window.removeEventListener('keydown', onWindow)
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    await asked()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(removed).not.toHaveBeenCalled()
  })
})
