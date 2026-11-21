import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionsSection } from './ConnectionsSection'
import type { ConnectionAction, ConnectionView } from './connectionMachine'

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => tauri)

afterEach(cleanup)

const usage = { label: 'Using ChatGPT plan', url: 'https://chatgpt.com/settings/usage' }
const signedOut: ConnectionView = {
  status: 'signed_out', email: null, connected: false, models: [], message: null, usage: null, show_notice: false,
}
const ready: ConnectionView = {
  ...signedOut, status: 'ready', connected: true, email: 'account@example.invalid',
  models: [{ id: 'fixture', display_name: 'Fixture model' }], usage,
}

function respond(handler: (action: ConnectionAction) => ConnectionView | null | Promise<ConnectionView | null>) {
  tauri.invoke.mockImplementation(async (_command: string, args: { action: ConnectionAction }) => handler(args.action))
}

describe('ChatGPT Connections settings', () => {
  beforeEach(() => {
    tauri.invoke.mockReset()
    tauri.isTauri.mockReset().mockReturnValue(true)
  })

  it('waits for consent, shows the model list and acknowledges the first-use notice', async () => {
    let finish: ((value: ConnectionView) => void) | undefined
    respond((action) => {
      if (action === 'read') return signedOut
      if (action === 'sign_in') return new Promise((resolve) => { finish = resolve })
      return null
    })
    render(<ConnectionsSection disabled={false} />)
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Continue with ChatGPT' })
    fireEvent.click(button)
    expect(await screen.findByText('Finish sign-in in your browser…')).toBeTruthy()
    expect(button.disabled).toBe(true)
    await waitFor(() => expect(finish).toBeTypeOf('function'))
    finish?.({ ...ready, show_notice: true })
    expect(await screen.findByRole('dialog', { name: /using your ChatGPT plan/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(tauri.invoke).toHaveBeenCalledWith('chatgpt_connection', { action: 'acknowledge' })
    expect(screen.getByText('account@example.invalid')).toBeTruthy()
    expect(screen.getByText('Available models')).toBeTruthy()
    expect(screen.getByText('Fixture model')).toBeTruthy()
  })

  it('keeps the account after declined consent and offers another consent attempt', async () => {
    const disabled: ConnectionView = { ...ready, status: 'plan_disabled', models: [], usage: null }
    respond((action) => action === 'enable_plan'
      ? { ...disabled, message: 'ChatGPT authorization was declined.' }
      : disabled)
    render(<ConnectionsSection disabled={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Enable plan usage' }))
    expect(await screen.findByText('ChatGPT authorization was declined.')).toBeTruthy()
    expect(screen.getByText('account@example.invalid')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Enable plan usage' })).toBeTruthy()
  })

  it('routes quota recovery and sign-out through the native connection', async () => {
    respond((action) => {
      if (action === 'manage_usage') return null
      if (action === 'sign_out') return signedOut
      return { ...ready, status: 'usage_limit', models: [] }
    })
    render(<ConnectionsSection disabled={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Manage usage' }))
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith('chatgpt_connection', { action: 'manage_usage' }))
    const signOut = screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out' })
    await waitFor(() => expect(signOut.disabled).toBe(false))
    fireEvent.click(signOut)
    expect(await screen.findByRole('button', { name: 'Continue with ChatGPT' })).toBeTruthy()
  })

  it('offers sign-in again when the saved registration is revoked', async () => {
    respond(() => ({ ...signedOut, status: 'revoked', email: 'account@example.invalid' }))
    render(<ConnectionsSection disabled={false} />)
    expect(await screen.findByRole('button', { name: 'Continue with ChatGPT' })).toBeTruthy()
    expect(screen.getByText('Sign in again to reconnect your ChatGPT account.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('keeps native authorization out of the browser transport', async () => {
    tauri.isTauri.mockReturnValue(false)
    render(<ConnectionsSection disabled={false} />)
    expect(await screen.findByText('ChatGPT sign-in is available in the desktop app.')).toBeTruthy()
    expect(tauri.invoke).not.toHaveBeenCalled()
  })
})
