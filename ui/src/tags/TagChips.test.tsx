import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TagChips } from './TagChips'

afterEach(() => cleanup())

const deep = { id: 'd', path: 'area/team/product/feature/subsystem/leaf-name' }

describe('TagChips with long paths', () => {
  it('shows the last two segments, with the full path as the title and the accessible name', () => {
    render(<TagChips tags={[deep, { id: 'l', path: 'orders' }]} label="Tags of Plan" />)
    const list = screen.getByRole('list', { name: 'Tags of Plan' })
    const [first, second] = within(list).getAllByRole('listitem')
    expect(first?.textContent).toContain('…/subsystem/leaf-name')
    expect(first?.textContent).toContain(deep.path)
    expect(screen.getByTitle(deep.path).textContent).toBe('…/subsystem/leaf-name')
    expect(second?.textContent).toContain('orders')
  })
})
