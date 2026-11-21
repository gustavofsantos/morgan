import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuitDialog } from './QuitDialog'

afterEach(cleanup)

function shown() {
  let hold: (running: number) => void = () => {}
  const quit = vi.fn(() => new Promise<void>(() => {}))
  render(<QuitDialog input={{ listen: (handler) => { hold = handler; return () => {} }, quit }} />)
  return { hold: (n: number) => act(() => hold(n)), quit }
}

describe('quit dialog', () => {
  it('shows nothing until a quit is held back', () => {
    shown()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('warns that a session is running, and Keep running or Escape closes it without quitting', () => {
    const { hold, quit } = shown()
    hold(1)
    expect(screen.getByRole('heading', { name: 'A session is running' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep running' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    hold(3)
    expect(screen.getByText(/3 sessions are/)).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(quit).not.toHaveBeenCalled()
  })

  it('quits when confirmed', () => {
    const { hold, quit } = shown()
    hold(1)
    fireEvent.click(screen.getByRole('button', { name: 'Quit and interrupt' }))
    expect(quit).toHaveBeenCalledTimes(1)
  })
})
