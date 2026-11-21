import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionOrb } from './SessionOrb'
import type { SessionSummary } from './core'

afterEach(cleanup)

const orb = (session: SessionSummary | undefined, selected = false) =>
  render(<SessionOrb nodeId="n1" selected={selected} style={{ width: 148 }} session={session} />)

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
})
