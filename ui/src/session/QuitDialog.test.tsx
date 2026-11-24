import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuitDialog } from './QuitDialog'
import type { QuitHold } from './quitGuard'

afterEach(cleanup)

function shown() {
  let hold: (held: QuitHold) => void = () => {}
  const quit = vi.fn(() => new Promise<void>(() => {}))
  render(<QuitDialog input={{ listen: (handler) => { hold = handler; return () => {} }, quit }} />)
  return { hold: (runs: number, terminals: QuitHold['terminals'] = []) => act(() => hold({ runs, terminals })), quit }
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

  it('lists the terminal programs a quit stops, next to the sessions', () => {
    const { hold, quit } = shown()
    hold(0, [{ id: 't1', title: 'storefront', program: 'claude' }])
    expect(screen.getByRole('heading', { name: 'A program is running in a terminal' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Terminals that stop' }).textContent).toBe('claude in storefront')
    fireEvent.click(screen.getByRole('button', { name: 'Quit and stop' }))
    expect(quit).toHaveBeenCalledTimes(1)
    cleanup()
    shown().hold(1, [{ id: 't1', title: 'storefront', program: 'claude' }, { id: 't2', title: 'checkout', program: 'vim' }])
    expect(screen.getByRole('heading', { name: 'Morgan is still working' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Quit and stop all' })).toBeTruthy()
  })

  it('quits when confirmed', () => {
    const { hold, quit } = shown()
    hold(1)
    fireEvent.click(screen.getByRole('button', { name: 'Quit and interrupt' }))
    expect(quit).toHaveBeenCalledTimes(1)
  })
})
