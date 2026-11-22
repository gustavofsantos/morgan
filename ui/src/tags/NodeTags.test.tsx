import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TagRef } from './core'
import { NodeTags } from './NodeTags'

const invokeCore = vi.fn()
vi.mock('../transport', () => ({ invokeCore: (...args: unknown[]) => invokeCore(...args) }))

afterEach(() => {
  cleanup()
  invokeCore.mockReset()
})

const allTags: TagRef[] = [{ id: 'l', path: 'orders' }]

describe('NodeTags', () => {
  it('says how many boards the content sits on, only when more than one', () => {
    const { rerender } = render(<NodeTags contentId="doc-1" title="Launch checklist" tags={[]} allTags={allTags} boards={3} />)
    expect(screen.getByText('On 3 boards')).toBeTruthy()
    rerender(<NodeTags contentId="doc-1" title="Launch checklist" tags={[]} allTags={allTags} boards={1} />)
    expect(screen.queryByText(/boards$/)).toBeNull()
  })

  it('shows an add failure in the footer and keeps the node usable', async () => {
    invokeCore.mockRejectedValue(new Error('tag is archived'))
    render(<NodeTags contentId="doc-1" title="Launch checklist" tags={[]} allTags={allTags} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add tag to Launch checklist' }))
    const field = screen.getByRole('combobox', { name: 'Add tag to Launch checklist' })
    fireEvent.change(field, { target: { value: 'orders' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('tag is archived'))
    expect(invokeCore).toHaveBeenCalledWith('apply_tag', { targetId: 'doc-1', tagId: 'l' })
    expect(screen.getByRole('button', { name: 'Add tag to Launch checklist' })).toBeTruthy()
  })

  it('shows a remove failure in the footer', async () => {
    invokeCore.mockRejectedValue(new Error('no such item'))
    render(<NodeTags contentId="post-1" title="post-it" tags={allTags} allTags={allTags} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag orders' }))
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('no such item'))
    expect(invokeCore).toHaveBeenCalledWith('remove_tag', { targetId: 'post-1', tagId: 'l' })
  })

  it('clears the error after a later write succeeds', async () => {
    invokeCore.mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
    render(<NodeTags contentId="post-1" title="post-it" tags={allTags} allTags={allTags} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag orders' }))
    await vi.waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag orders' }))
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
