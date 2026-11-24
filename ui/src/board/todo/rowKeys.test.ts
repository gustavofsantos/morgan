import { describe, expect, it } from 'vitest'
import type { TodoItem } from './items'
import { rowCommand, type RowKeys } from './rowKeys'

const item = (id: string, text = id): TodoItem => ({ id, order: id, text, checked: false, checkedAt: undefined, due: undefined, assignee: undefined })
const ITEMS = [item('a'), item('b'), item('c')]
const keys = (key: string, extra: Partial<RowKeys> = {}): RowKeys => ({ key, alt: false, shift: false, meta: false, ctrl: false, ...extra })

describe('todo row keys', () => {
  it('Enter adds an item below', () => {
    expect(rowCommand(keys('Enter'), ITEMS[1], ITEMS)).toEqual({ type: 'add', after: 'b' })
    expect(rowCommand(keys('Enter', { shift: true }), ITEMS[1], ITEMS)).toBeNull()
  })

  it('Backspace removes an empty item and goes to the one above, else below', () => {
    expect(rowCommand(keys('Backspace'), ITEMS[1], ITEMS)).toBeNull()
    expect(rowCommand(keys('Backspace'), item('b', ''), ITEMS)).toEqual({ type: 'remove', id: 'b', focus: 'a' })
    expect(rowCommand(keys('Backspace'), item('a', ''), ITEMS)).toEqual({ type: 'remove', id: 'a', focus: 'b' })
    expect(rowCommand(keys('Backspace'), item('a', ''), [item('a', '')])).toEqual({ type: 'remove', id: 'a', focus: null })
  })

  it('Alt+Shift+arrows move the item and stop at the ends', () => {
    const mod = { alt: true, shift: true }
    expect(rowCommand(keys('ArrowUp', mod), ITEMS[1], ITEMS)).toEqual({ type: 'move', id: 'b', after: null })
    expect(rowCommand(keys('ArrowDown', mod), ITEMS[0], ITEMS)).toEqual({ type: 'move', id: 'a', after: 'b' })
    expect(rowCommand(keys('ArrowUp', mod), ITEMS[0], ITEMS)).toBeNull()
    expect(rowCommand(keys('ArrowDown', mod), ITEMS[2], ITEMS)).toBeNull()
  })

  it('plain arrows walk the list', () => {
    expect(rowCommand(keys('ArrowDown'), ITEMS[0], ITEMS)).toEqual({ type: 'focus', id: 'b' })
    expect(rowCommand(keys('ArrowUp'), ITEMS[0], ITEMS)).toBeNull()
  })

  it('undo and redo keys, Escape leaves, other keys are the field\'s', () => {
    expect(rowCommand(keys('z', { meta: true }), ITEMS[0], ITEMS)).toEqual({ type: 'undo' })
    expect(rowCommand(keys('Z', { ctrl: true, shift: true }), ITEMS[0], ITEMS)).toEqual({ type: 'redo' })
    expect(rowCommand(keys('a', { meta: true }), ITEMS[0], ITEMS)).toBeNull()
    expect(rowCommand(keys('Escape'), ITEMS[0], ITEMS)).toEqual({ type: 'leave' })
    expect(rowCommand(keys('x'), ITEMS[0], ITEMS)).toBeNull()
  })
})
