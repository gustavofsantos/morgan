import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TagRef } from './core'
import { TagChips } from './TagChips'
import { TagInput } from './TagInput'

const invokeCore = vi.fn(async (command: string) => (command === 'tags_tree' ? [] : 'new-tag'))
vi.mock('../transport', () => ({ invokeCore: (...args: unknown[]) => invokeCore(...(args as [string])) }))

afterEach(cleanup)

const tags: TagRef[] = [
  { id: 'l', path: 'orders' },
  { id: 'lp', path: 'orders/returns' },
]

describe('TagInput', () => {
  it('lists matches as options, and Enter chooses the highlighted one', () => {
    const onChoose = vi.fn()
    render(<TagInput tags={tags} applied={[]} label="Add tag" onChoose={onChoose} />)
    const field = screen.getByRole('combobox', { name: 'Add tag' })
    fireEvent.change(field, { target: { value: 'ret' } })

    expect(screen.getAllByRole('option')[0]?.textContent).toBe('#orders/returns')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onChoose).toHaveBeenCalledWith({ id: 'lp', path: 'orders/returns' })
  })

  it('creates a path only when the create row is chosen with the arrow keys', async () => {
    const onChoose = vi.fn()
    render(<TagInput tags={tags} applied={[]} label="Add tag" onChoose={onChoose} />)
    const field = screen.getByRole('combobox', { name: 'Add tag' })
    fireEvent.change(field, { target: { value: 'orders/carts' } })

    const create = screen.getByRole('option', { name: /Create tag orders\/carts/ })
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(field.getAttribute('aria-activedescendant')).toBe(create.id)
    fireEvent.keyDown(field, { key: 'Enter' })
    await vi.waitFor(() => expect(onChoose).toHaveBeenCalled())
  })

  it('moves the highlight with arrows and cancels on Escape', () => {
    const onCancel = vi.fn()
    render(<TagInput tags={tags} applied={[]} label="Add tag" onChoose={vi.fn()} onCancel={onCancel} />)
    const field = screen.getByRole('combobox', { name: 'Add tag' })
    fireEvent.change(field, { target: { value: 'orders' } })
    expect(screen.getAllByRole('option')).toHaveLength(2)
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /orders\/returns/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalled()
    expect((field as HTMLInputElement).value).toBe('')
  })

  it('chooses a row with a click and hides tags already applied', () => {
    const onChoose = vi.fn()
    render(<TagInput tags={tags} applied={[{ id: 'l', path: 'orders' }]} label="Add tag" onChoose={onChoose} />)
    const field = screen.getByRole('combobox', { name: 'Add tag' })
    fireEvent.change(field, { target: { value: 'orders' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['#orders/returns'])
    fireEvent.click(screen.getByRole('option'))
    expect(onChoose).toHaveBeenCalledWith({ id: 'lp', path: 'orders/returns' })
  })

  it('shows a hint when there are no tags yet', () => {
    render(<TagInput tags={[]} applied={[]} label="Add tag" onChoose={vi.fn()} />)
    expect(screen.getByText('No tags yet. Type a path to create one.')).toBeTruthy()
  })
})

describe('TagChips', () => {
  it('shows each tag with a remove button that reports the tag', () => {
    const onRemove = vi.fn()
    render(<TagChips tags={tags} label="Tags of Shipment" onRemove={onRemove} />)
    expect(screen.getByRole('list', { name: 'Tags of Shipment' }).textContent).toContain('orders/returns')
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag orders/returns' }))
    expect(onRemove).toHaveBeenCalledWith({ id: 'lp', path: 'orders/returns' })
  })

  it('renders read-only chips without remove buttons, and nothing for no tags', () => {
    render(<TagChips tags={tags} label="Tags" />)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    const empty = render(<TagChips tags={[]} label="Tags" />)
    expect(empty.container.innerHTML).toBe('')
  })
})

describe('TagChips merge', () => {
  it('merges a chip into a picked existing tag, without offering to create one', async () => {
    const onMerge = vi.fn(async () => undefined)
    render(<TagChips tags={[tags[1]]} allTags={tags} label="Tags" onMerge={onMerge} />)
    fireEvent.click(screen.getByRole('button', { name: 'Tag options for orders/returns' }))
    fireEvent.click(screen.getByRole('button', { name: 'Merge into…' }))

    const field = screen.getByRole('combobox', { name: 'Merge orders/returns into' })
    fireEvent.change(field, { target: { value: 'orders/carts' } })
    expect(screen.queryByRole('option', { name: /Create tag/ })).toBeNull()
    fireEvent.change(field, { target: { value: 'orders' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['#orders'])
    fireEvent.keyDown(field, { key: 'Enter' })

    await vi.waitFor(() => expect(onMerge).toHaveBeenCalledWith(tags[1], tags[0]))
    await vi.waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  })

  it('shows a rejected merge in the menu', async () => {
    const onMerge = vi.fn(async () => {
      throw new Error('move or archive its children first')
    })
    render(<TagChips tags={[tags[0]]} allTags={tags} label="Tags" onMerge={onMerge} />)

    fireEvent.click(screen.getByRole('button', { name: 'Tag options for orders' }))
    fireEvent.click(screen.getByRole('button', { name: 'Merge into…' }))
    const field = screen.getByRole('combobox', { name: 'Merge orders into' })
    fireEvent.change(field, { target: { value: 'orders/returns' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('move or archive its children first'))
  })
})
