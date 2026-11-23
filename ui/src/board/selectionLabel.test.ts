import { describe, expect, it } from 'vitest'
import type { BoardView } from './boardView'
import type { BoardNode } from './model'
import { selectionInfo } from './selectionLabel'

const node = (id: string, x: number): BoardNode => ({ id, kind: 'postit', contentId: `c-${id}`, x, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a0' })
// Two notes on the Summer sale launch board.
const nodes = [node('gift-notes', 0), node('courier', 300)]
const view = { nodes, edges: [], title: 'Summer sale launch', node: (id: string) => nodes.find((item) => item.id === id) } as BoardView

describe('selection info', () => {
  it('is empty with nothing (on the board) selected', () => {
    expect(selectionInfo(view, { ids: [], resizing: null })).toBe('')
    expect(selectionInfo(view, { ids: ['gone'], resizing: null })).toBe('')
  })
  it('counts several items and sizes one', () => {
    expect(selectionInfo(view, { ids: ['gift-notes', 'courier', 'gone'], resizing: null })).toBe('2 items')
    expect(selectionInfo(view, { ids: ['courier'], resizing: null })).toBe('180 × 150')
  })
  it('follows a resize in progress, rounded to board pixels', () => {
    expect(selectionInfo(view, { ids: ['courier'], resizing: [{ id: 'courier', x: 0, y: 0, w: 240.4, h: 199.6 }] })).toBe('240 × 200')
  })
})
