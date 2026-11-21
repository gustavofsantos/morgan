import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SettingsState } from './core'
import { settingsState } from './fixtures'
import type { SettingsContext } from './settingsMachine'
import { SettingsDialog } from './SettingsDialog'

afterEach(cleanup)

function open(view: SettingsState | null, change: Partial<SettingsContext> = {}) {
  const send = vi.fn()
  const context: SettingsContext = {
    view,
    open: true,
    draft: view?.settings.data_dir ?? '',
    dirty: false,
    pending: {},
    message: null,
    saved: false,
    ...change,
  }
  render(<SettingsDialog settings={{ context, send }} />)
  return send
}

describe('SettingsDialog', () => {
  it('renders nothing while closed or before the file is read', () => {
    open(settingsState(), { open: false })
    open(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the file path and sends the grid switch and the data folder', () => {
    const send = open(settingsState(), { draft: '~/notes', saved: true })
    expect(screen.getByText('/home/u/.config/morgan/config.toml')).toBeTruthy()
    expect(screen.getByText('saved')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Dot grid' }))
    expect(send).toHaveBeenCalledWith({ type: 'SET_GRID', value: false })
    fireEvent.change(screen.getByLabelText('Data folder'), { target: { value: '~/x' } })
    expect(send).toHaveBeenCalledWith({ type: 'DRAFT', text: '~/x' })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(send).toHaveBeenCalledWith({ type: 'APPLY_DATA_DIR' })
  })

  it('offers "Use default" only when the file sets a folder', () => {
    const none = open(settingsState())
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Use default' }).disabled).toBe(true)
    none.mockClear()
    cleanup()
    const some = open(settingsState({ settings: { data_dir: '~/a', canvas: { grid: true } } }))
    fireEvent.click(screen.getByRole('button', { name: 'Use default' }))
    expect(some).toHaveBeenCalledWith({ type: 'USE_DEFAULT_DATA_DIR' })
  })

  it('says when a restart is needed and whether a store is already there', () => {
    const next = { ...settingsState().data_dir, next: '/data/new', restart_required: true }
    open(settingsState({ data_dir: { ...next, store_exists_at_next: false } }))
    expect(screen.getByText(/No store there yet/)).toBeTruthy()
    cleanup()
    open(settingsState({ data_dir: { ...next, store_exists_at_next: true } }))
    expect(screen.getByText(/A store already exists there/)).toBeTruthy()
  })

  it('shows a save error next to the field', () => {
    open(settingsState(), { message: 'data_dir must be absolute' })
    expect(screen.getByRole('alert').textContent).toBe('data_dir must be absolute')
    expect(screen.getByLabelText('Data folder').getAttribute('aria-invalid')).toBe('true')
  })

  it('locks every control while the file is invalid and shows the parse error', () => {
    open(settingsState({ error: 'TOML parse error at line 3' }))
    expect(screen.getByRole('alert').textContent).toContain('TOML parse error at line 3')
    expect(screen.getByRole<HTMLInputElement>('switch').disabled).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true)
  })

  it('shows the environment folder read-only', () => {
    open(settingsState({ data_dir: { ...settingsState().data_dir, next: '/srv/test', source: 'env' } }))
    const field = screen.getByRole<HTMLInputElement>('textbox')
    expect(field.value).toBe('/srv/test')
    expect(field.disabled).toBe(true)
    expect(screen.getByText(/Set by MORGAN_DATA_DIR/)).toBeTruthy()
  })

  it('closes with Escape without letting the key reach the board, and on a backdrop click', () => {
    const send = open(settingsState())
    const outside = vi.fn()
    window.addEventListener('keydown', outside)
    fireEvent.keyDown(screen.getByRole('switch'), { key: 'Escape' })
    fireEvent.keyDown(screen.getByRole('switch'), { key: 'Delete' })
    window.removeEventListener('keydown', outside)
    expect(send).toHaveBeenCalledWith({ type: 'CLOSE' })
    expect(outside).not.toHaveBeenCalled()
    send.mockClear()
    fireEvent.pointerDown(screen.getByRole('dialog'))
    expect(send).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(send).toHaveBeenCalledWith({ type: 'CLOSE' })
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(send).toHaveBeenCalledTimes(2)
  })
})
