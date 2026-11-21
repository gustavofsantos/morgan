import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeSession, type SessionEvent, type SessionSummary } from '../session/sessionCore'
import { SessionOrb } from './SessionOrb'

vi.mock('../session/sessionCore', () => ({ subscribeSession: vi.fn(() => () => {}) }))

let frames: FrameRequestCallback[] = []
const nextFrame = () => act(() => { const due = frames; frames = []; due.forEach((callback) => callback(0)) })
beforeEach(() => {
  frames = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.push(callback); return frames.length })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const orb = (session: SessionSummary | undefined, selected = false) =>
  render(<SessionOrb nodeId="n1" sessionId="s1" selected={selected} style={{ width: 148 }} session={session} />)

describe('session orb', () => {
  it('is a button that reports it is not expanded, named for the session and its status', () => {
    orb({ id: 's1', title: 'Ledger retry', state: 'running' })
    const button = screen.getByRole('button', { name: 'Ledger retry, Running' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('data-node-id')).toBe('n1')
    expect(button.getAttribute('data-run')).toBe('running')
    expect(screen.getByText('Ledger retry')).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
  })

  it.each([
    ['idle', 'Ready'],
    ['completed', 'Ready'],
    ['stopped', 'Stopped'],
    ['failed', 'Failed'],
  ] as const)('shows %s as %s and does not animate', (state, label) => {
    orb({ id: 's1', title: 'Agent', state })
    expect(screen.getByText(label)).toBeTruthy()
    expect(screen.getByRole('button').getAttribute('data-run')).toBe('idle')
  })

  it('shows a ready session before its first read, and marks selection', () => {
    orb(undefined, true)
    const button = screen.getByRole('button', { name: 'Session, Ready' })
    expect(button.hasAttribute('data-selected')).toBe(true)
  })

  it('follows the run stream: running at once, and Ready when the run completes', () => {
    let emit: (event: SessionEvent) => void = () => {}
    vi.mocked(subscribeSession).mockImplementation((_id, onEvent) => { emit = onEvent; return () => {} })
    orb({ id: 's1', title: 'Agent', state: 'idle' })
    expect(screen.getByRole('button').getAttribute('data-run')).toBe('idle')
    act(() => emit({ type: 'snapshot', state: 'idle', items: [], partial: [] }))
    act(() => emit({ type: 'state', state: 'running' }))
    nextFrame()
    expect(screen.getByRole('button', { name: 'Agent, Running' }).getAttribute('data-run')).toBe('running')
    act(() => emit({ type: 'state', state: 'completed' }))
    nextFrame()
    expect(screen.getByRole('button', { name: 'Agent, Ready' }).getAttribute('data-run')).toBe('idle')
  })

  it('listens to its own session, and stops listening when it goes', () => {
    const unsubscribe = vi.fn()
    vi.mocked(subscribeSession).mockImplementation(() => unsubscribe)
    const { unmount } = orb(undefined)
    expect(subscribeSession).toHaveBeenCalledWith('s1', expect.any(Function), expect.any(Function))
    unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
