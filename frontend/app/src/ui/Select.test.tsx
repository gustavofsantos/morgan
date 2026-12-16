import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Select } from './Select'

afterEach(cleanup)

const OPTIONS = [
  { id: 'talvez', label: 'Talvez' },
  { id: 'fazendo', label: 'Fazendo' },
  { id: 'feito', label: 'Feito' },
]

function renderSelect(onChange = vi.fn()) {
  render(<Select label="Coluna" value="talvez" options={OPTIONS} onChange={onChange} />)
  return { onChange, trigger: screen.getByRole('combobox', { name: 'Coluna' }) }
}

describe('Select', () => {
  it('shows the current option under its name', () => {
    const { trigger } = renderSelect()
    expect(trigger.textContent).toContain('Talvez')
  })

  it('opens the menu and reports the option chosen', async () => {
    const { onChange, trigger } = renderSelect()
    fireEvent.click(trigger)
    const option = await screen.findByRole('option', { name: 'Feito' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    expect(onChange).toHaveBeenCalledWith('feito')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('closes on Escape without choosing', async () => {
    const { onChange, trigger } = renderSelect()
    fireEvent.click(trigger)
    fireEvent.keyDown(await screen.findByRole('listbox'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
  })
})
