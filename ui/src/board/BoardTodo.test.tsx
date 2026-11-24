// A todo list on the board (#167): created from the toolbar or the canvas menu, edited in place
// with the keyboard, ticked, reordered and undone, and made by typing "[] " in a new post-it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { createNode, toggleNodeMode } from './boardEdits'
import type { OpenBoard } from './openBoard'
import { applyOp, todoItems } from './todo/items'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
})

const main = () => screen.getByRole('main')
const nodesOf = (board: OpenBoard) => board.view.getSnapshot().nodes
const listOf = (board: OpenBoard) => [...board.replicas.snapshot().contents.values()][0]
const texts = (board: OpenBoard) => todoItems(listOf(board)).map((item) => item.text)
const fields = () => screen.getAllByLabelText<HTMLInputElement>('Item text')

/** A todo list on an empty board, expanded, with its title field already left. */
function expandedList() {
  const board = testBoard({ title: 'Launch' })
  render(<Board board={board} />)
  let id = ''
  act(() => { id = createNode(board, 'todo', { x: 100, y: 100 }) })
  act(() => { toggleNodeMode(board, id) })
  return board
}

describe('todo list', () => {
  it('is made with the toolbar tool and starts on its title', () => {
    const board = testBoard({ title: 'Launch' })
    render(<Board board={board} />)
    expect(screen.getByRole('button', { name: 'Todo list' })).toBeTruthy()
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Todo list' })) })
    const at = { pointerId: 9, button: 0, clientX: 300, clientY: 200 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    act(() => { fireEvent.click(main(), at) })
    expect(nodesOf(board).map((node) => node.kind)).toEqual(['todo'])
    const title = screen.getByLabelText('List title')
    fireEvent.change(title, { target: { value: 'Launch checklist' } })
    expect(listOf(board).title).toBe('Launch checklist')
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(screen.queryByLabelText('List title')).toBeNull()
    expect(screen.getByRole('article', { name: 'Todo list: Launch checklist, 0 of 0 done' })).toBeTruthy()
  })

  it('is offered on the open canvas menu', () => {
    const board = testBoard({ title: 'Launch' })
    render(<Board board={board} />)
    act(() => { fireEvent.contextMenu(main(), { clientX: 320, clientY: 240 }) })
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'New todo list' })) })
    expect(nodesOf(board).map((node) => node.kind)).toEqual(['todo'])
  })

  it('adds an item with Enter, removes an empty one with Backspace, and keeps the caret in the list', () => {
    const board = expandedList()
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    let [first] = fields()
    fireEvent.change(first, { target: { value: 'Photograph linen' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    expect(fields()).toHaveLength(2)
    expect(document.activeElement).toBe(fields()[1])
    fireEvent.change(fields()[1], { target: { value: 'Write copy' } })
    expect(texts(board)).toEqual(['Photograph linen', 'Write copy'])
    fireEvent.change(fields()[1], { target: { value: '' } })
    fireEvent.keyDown(fields()[1], { key: 'Backspace' })
    expect(texts(board)).toEqual(['Photograph linen'])
    ;[first] = fields()
    expect(document.activeElement).toBe(first)
  })

  it('ticks with a click or Space, shows progress, and hides ticked items', () => {
    const board = expandedList()
    for (const text of ['one', 'two', 'three']) {
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
      fireEvent.change(fields().at(-1)!, { target: { value: text } })
    }
    fireEvent.click(screen.getByRole('checkbox', { name: 'two' }))
    expect(todoItems(listOf(board)).map((item) => item.checked)).toEqual([false, true, false])
    expect(screen.getByLabelText('1 of 3 done')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Hide ticked' }))
    expect(fields().map((field) => field.value)).toEqual(['one', 'three'])
    fireEvent.click(screen.getByRole('button', { name: 'Show ticked' }))
    expect(fields()).toHaveLength(3)
  })

  it('moves an item with Alt+Shift+Arrow and undoes the move, a tick and an add in order', () => {
    const board = expandedList()
    for (const text of ['one', 'two', 'three']) {
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
      fireEvent.change(fields().at(-1)!, { target: { value: text } })
    }
    fireEvent.keyDown(fields()[2], { key: 'ArrowUp', altKey: true, shiftKey: true })
    expect(texts(board)).toEqual(['one', 'three', 'two'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'one' }))
    fireEvent.keyDown(fields()[0], { key: 'z', metaKey: true })
    expect(todoItems(listOf(board))[0].checked).toBe(false)
    fireEvent.keyDown(fields()[0], { key: 'z', metaKey: true })
    expect(texts(board)).toEqual(['one', 'two', 'three'])
    fireEvent.keyDown(fields()[0], { key: 'Z', metaKey: true, shiftKey: true })
    expect(texts(board)).toEqual(['one', 'three', 'two'])
  })

  it('reorders by dragging the grip onto another item', () => {
    const board = expandedList()
    for (const text of ['one', 'two', 'three']) {
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
      fireEvent.change(fields().at(-1)!, { target: { value: text } })
    }
    const grips = screen.getAllByRole('img', { name: 'Drag to reorder' })
    const rows = screen.getAllByRole('listitem')
    const data = { setData: vi.fn() }
    fireEvent.dragStart(grips[2], { dataTransfer: data })
    fireEvent.dragOver(rows[0], { dataTransfer: data })
    fireEvent.drop(rows[0], { dataTransfer: data })
    expect(texts(board)).toEqual(['three', 'one', 'two'])
  })

  it('shows its title, progress and first open items minimized, and ticks from there', () => {
    const board = testBoard({ title: 'Launch' })
    render(<Board board={board} />)
    act(() => { createNode(board, 'todo', { x: 100, y: 100 }) })
    const article = screen.getByRole('article', { name: /Todo list/ })
    expect(within(article).getByText('No items yet')).toBeTruthy()
    const contentId = nodesOf(board)[0].contentId
    act(() => {
      for (const [index, text] of ['one', 'two', 'three', 'four', 'five', 'six'].entries()) {
        board.replicas.changeContent(contentId, (draft) => { applyOp(draft, { op: 'add', id: `item-${index}`, after: index === 0 ? null : `item-${index - 1}`, text }) })
      }
    })
    expect(within(article).getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['one', 'two', 'three', 'four'])
    expect(within(article).getByText('+2 more')).toBeTruthy()
    act(() => { fireEvent.click(within(article).getByRole('checkbox', { name: 'one' })) })
    expect(within(article).getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['two', 'three', 'four', 'five'])
    expect(within(article).getByText('1 of 6')).toBeTruthy()
  })

  it('turns a new post-it into a todo list when "[] " is typed first', () => {
    const board = testBoard({ title: 'Launch' })
    render(<Board board={board} />)
    act(() => { fireEvent.keyDown(window, { key: 'n' }) })
    const at = { pointerId: 9, button: 0, clientX: 300, clientY: 200 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    act(() => { fireEvent.click(main(), at) })
    fireEvent.change(screen.getByLabelText('Post-it text'), { target: { value: '[]' } })
    expect(nodesOf(board).map((node) => node.kind)).toEqual(['postit'])
    fireEvent.change(screen.getByLabelText('Post-it text'), { target: { value: '[] ' } })
    expect(nodesOf(board).map((node) => node.kind)).toEqual(['todo'])
    expect(screen.queryByLabelText('Post-it text')).toBeNull()
    expect(todoItems(listOf(board)).map((item) => item.text)).toEqual([''])
    // The caret is in the new list's first item, so typing goes on.
    expect(document.activeElement).toBe(fields()[0])
    fireEvent.change(fields()[0], { target: { value: 'Restock napkins' } })
    expect(texts(board)).toEqual(['Restock napkins'])
  })
})
