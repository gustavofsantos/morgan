import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { createNode, createText, setTextContent, toggleNodeMode } from './boardEdits'
import { scalar } from './content'
import type { OpenBoard } from './openBoard'
import { rememberLeftView } from './viewport'
import { invoke } from '@tauri-apps/api/core'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

const emptyBoard = () => testBoard()
const nodesOf = (board: OpenBoard) => board.view.getSnapshot().nodes
const edgesOf = (board: OpenBoard) => board.view.getSnapshot().edges
/** The board's records as `open_board_records` returns them. */
const recordsOf = (board: OpenBoard) => Object.fromEntries(board.scene.records().map((record) => [record.id, { ...record.fields }]))
const main = () => screen.getByRole('main')

beforeEach(() => {
  // happy-dom has no layout or pointer capture.
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
})

const press = (key: string, init: KeyboardEventInit = {}) => act(() => { fireEvent.keyDown(window, { key, ...init }) })

/** Right-click a node, as the pointer does: press (selects it), then the contextmenu event. */
function openMenu(element: Element) {
  act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 2, clientX: 120, clientY: 120 }) })
  act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 2, clientX: 120, clientY: 120 }) })
  act(() => { fireEvent.contextMenu(element, { clientX: 120, clientY: 120 }) })
}
const chooseFromMenu = (element: Element, name: string) => {
  openMenu(element)
  act(() => { fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${name}`) })) })
}
const nodeElement = (container: HTMLElement, id: string) => container.querySelector(`[data-node-id="${id}"]`)!

/** A click with a creation tool: the place tool takes the press and places on release. */
function placeNode(tool: 'd' | 'n' | 's', x: number, y: number) {
  press(tool)
  const at = { pointerId: 9, button: 0, clientX: x, clientY: y }
  act(() => { fireEvent.pointerDown(main(), at) })
  act(() => { fireEvent.pointerUp(main(), at) })
  act(() => { fireEvent.click(main(), at) })
}

describe('Board', () => {
  it('shows the title, the toolbar and the empty state', () => {
    render(<Board board={emptyBoard()} />)
    expect(screen.getByText('My board')).toBeTruthy()
    expect(screen.getByRole('toolbar')).toBeTruthy()
    expect(screen.getByText(/Empty board/)).toBeTruthy()
  })

  it('places a post-it and a doc with the tool keys, then returns to the pointer tool', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    placeNode('n', 200, 200)
    placeNode('d', 400, 300)
    expect(nodesOf(board).map((node) => node.kind)).toEqual(['postit', 'doc'])
    expect(screen.getByRole('button', { name: 'Pointer' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the first blocks of a minimized doc as read-only text', () => {
    const board = emptyBoard()
    const id = createNode(board, 'doc', { x: 100, y: 100 })
    const contentId = nodesOf(board).find((node) => node.id === id)!.contentId
    board.replicas.changeContent(contentId, (doc) => {
      doc.blocks!.a = { order: scalar('a0'), type: scalar('heading'), text: 'Launch checklist', attrs: { level: 1 } }
      doc.blocks!.b = { order: scalar('a1'), type: scalar('paragraph'), text: 'Photos first, then prices' }
    })
    render(<Board board={board} />)
    expect(screen.getByText('Launch checklist')).toBeTruthy()
    expect(screen.getByText('Photos first, then prices')).toBeTruthy()
  })

  it('mounts a live editor when a doc is expanded and removes it when minimized', () => {
    const board = emptyBoard()
    const id = createNode(board, 'doc', { x: 100, y: 100 })
    const contentId = nodesOf(board).find((node) => node.id === id)!.contentId
    board.replicas.changeContent(contentId, (doc) => {
      doc.blocks!.a = { order: scalar('a0'), type: scalar('paragraph'), text: 'Live text' }
    })
    const { container } = render(<Board board={board} />)
    expect(document.querySelector('.ProseMirror')).toBeNull()
    chooseFromMenu(nodeElement(container, id), 'Expand')
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('Live text')
    // An edit made elsewhere (MCP, a poll) shows in the open editor.
    act(() => board.replicas.changeContent(contentId, (doc) => A.splice(doc, ['blocks', 'a', 'text'], 0, 0, 'MCP: ')))
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('MCP: Live text')
    chooseFromMenu(nodeElement(container, id), 'Minimize')
    expect(document.querySelector('.ProseMirror')).toBeNull()
  })

  it('keeps the expanded and focus views open while document content arrives', () => {
    const source = emptyBoard()
    toggleNodeMode(source, createNode(source, 'doc', { x: 100, y: 100 }))
    const [node] = nodesOf(source)
    const content = source.replicas.snapshot().contents.get(node.contentId)!
    const board = testBoard({ id: source.id, records: recordsOf(source) })
    const { container } = render(<Board board={board} />)
    fireEvent.doubleClick(nodeElement(container, node.id).querySelector('.node__header')!)
    expect(screen.getAllByText('Loading document…')).toHaveLength(2)
    expect(screen.queryByRole('textbox', { name: 'Document body' })).toBeNull()
    act(() => board.replicas.receive([{ docId: node.contentId, bytes: A.save(content) }]))
    expect(screen.queryByText('Loading document…')).toBeNull()
    expect(screen.getAllByRole('textbox', { name: 'Document body' })).toHaveLength(2)
  })

  it('switches tool from the toolbar', () => {
    render(<Board board={emptyBoard()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connection' }))
    expect(screen.getByRole('button', { name: 'Connection' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('places a session with the S tool: creates it in the store, shows the orb and selects it', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'create_session') return { id: 'session-1', title: 'New session', state: 'idle' }
      if (command === 'session_summaries') return [{ id: 'session-1', title: 'New session', state: 'running' }]
      return undefined
    })
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    expect(screen.getByRole('button', { name: 'Agent session' })).toBeTruthy()
    placeNode('s', 200, 200)
    await act(async () => undefined)
    const [node] = nodesOf(board)
    expect(node).toMatchObject({ kind: 'session', contentId: 'session-1' })
    expect(board.replicas.snapshot().contents.size).toBe(0)
    const orb = await screen.findByRole('button', { name: 'New session, Running' })
    expect(orb.getAttribute('aria-expanded')).toBe('false')
    expect(nodeElement(container, node.id)).toBe(orb)
    expect(orb.hasAttribute('data-selected')).toBe(true)
    // Space leaves a session at its one size; the context menu offers only removal.
    press(' ')
    expect(nodesOf(board)[0]).toMatchObject({ mode: 'minimized', w: 148, h: 136 })
    openMenu(orb)
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([expect.stringMatching(/^Remove from board/)])
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })

  it('places nothing when the session cannot be created', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'create_session') throw new Error('store is locked')
      return undefined
    })
    const board = emptyBoard()
    render(<Board board={board} />)
    placeNode('s', 200, 200)
    await act(async () => undefined)
    expect(nodesOf(board)).toHaveLength(0)
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })

  it('edits a new post-it and stores its text', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    placeNode('n', 100, 100)
    const input = screen.getByLabelText('Post-it text')
    fireEvent.change(input, { target: { value: 'Restock the linen napkins' } })
    expect(board.replicas.snapshot().contents.size).toBe(1)
    expect([...board.replicas.snapshot().contents.values()][0].text).toBe('Restock the linen napkins')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByLabelText('Post-it text')).toBeNull()
    expect(screen.getByText('Restock the linen napkins')).toBeTruthy()
  })

  it('selects a node on click, nudges it with arrows, and archives it with Delete, then restores with undo', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(board)
    const element = container.querySelector(`[data-node-id="${node.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    expect(element.getAttribute('data-selected')).toBe('true')

    press('ArrowRight', { shiftKey: true })
    expect(nodesOf(board)[0].x).toBe(node.x + 10)

    press('Delete')
    expect(nodesOf(board)).toHaveLength(0)
    expect(screen.getByText(/Document removed from board/)).toBeTruthy()
    press('z', { metaKey: true })
    expect(nodesOf(board)).toHaveLength(1)
    expect(screen.queryByText(/removed from board/)).toBeNull()
  })

  it('shows the selection info chip: one item’s size, then the count of several (#158)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    expect(screen.queryByLabelText('Selection')).toBeNull()
    placeNode('d', 100, 100)
    expect(screen.getByLabelText('Selection').textContent).toBe('290 × 230')
    act(() => { createNode(board, 'postit', { x: 500, y: 100 }) })
    press('a', { metaKey: true })
    expect(screen.getByLabelText('Selection').textContent).toBe('2 items')
  })

  it('draws a shape with R, types into it at once, commits on Escape as one undo step, and edits it again with Enter (#155)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    press('r')
    const at = { pointerId: 9, button: 0, clientX: 400, clientY: 300 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    const [shape] = board.view.getSnapshot().shapes
    expect(shape).toMatchObject({ shape: 'rectangle', x: 200, y: 130, w: 160, h: 100 })
    const field = screen.getByRole('textbox', { name: 'Shape text' })
    expect(document.activeElement).toBe(field)
    act(() => { fireEvent.change(field, { target: { value: 'Paid?' } }) })
    act(() => { fireEvent.keyDown(field, { key: 'Escape' }) })
    expect(screen.queryByRole('textbox', { name: 'Shape text' })).toBeNull()
    expect(board.scene.get(shape.id)?.fields.text).toBe('Paid?')
    expect(screen.getByText('Rectangle: Paid?')).toBeTruthy()

    press('Enter')
    const again = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Shape text' })
    expect(again.value).toBe('Paid?')
    act(() => { fireEvent.change(again, { target: { value: '' } }) })
    act(() => { fireEvent.blur(again) })
    expect(board.scene.get(shape.id)?.fields.text).toBeUndefined()
    board.scene.undo()
    expect(board.scene.get(shape.id)?.fields.text).toBe('Paid?')
    expect(board.view.getSnapshot().shapes).toHaveLength(1)
  })

  it('places text with T and opens its editor; Escape on empty text removes it (#157)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    press('t')
    expect(main().dataset.cursor).toBe('text')
    const at = { pointerId: 9, button: 0, clientX: 400, clientY: 300 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    const [text] = board.view.getSnapshot().texts
    expect(text).toMatchObject({ kind: 'text', wrap: false, size: 16 })
    const editor = screen.getByRole('textbox', { name: 'Board text' })
    act(() => { fireEvent.keyDown(editor, { key: 'Escape' }) })
    expect(screen.queryByRole('textbox', { name: 'Board text' })).toBeNull()
    expect(board.view.getSnapshot().texts).toHaveLength(0)
  })

  it('edits text again with Enter, where the size and alignment keys apply on save (#157)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    act(() => {
      const id = createText(board, { x: 0, y: 0 }, null)
      setTextContent(board, id, { blocks: [{ type: 'paragraph', runs: [{ text: 'Summer sale' }] }] })
    })
    expect(screen.getByText('Text: Summer sale')).toBeTruthy()
    press('a', { metaKey: true })
    press('Enter')
    const editor = screen.getByRole('textbox', { name: 'Board text' })
    expect(editor.textContent).toBe('Summer sale')
    expect(document.querySelectorAll('.board-text')).toHaveLength(1)
    act(() => { fireEvent.keyDown(editor, { key: '.', keyCode: 190, shiftKey: true, ctrlKey: true }) })
    act(() => { fireEvent.keyDown(editor, { key: 'E', keyCode: 69, shiftKey: true, ctrlKey: true }) })
    act(() => { fireEvent.keyDown(editor, { key: 'Escape' }) })
    expect(board.view.getSnapshot().texts[0]).toMatchObject({ size: 20, align: 'center' })
    press('Delete')
    expect(screen.getByText('Text removed from board')).toBeTruthy()
  })

  it('removes a selected shape with Delete and offers to undo it (#155)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    press('r')
    const at = { pointerId: 9, button: 0, clientX: 400, clientY: 300 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    act(() => { fireEvent.keyDown(screen.getByRole('textbox', { name: 'Shape text' }), { key: 'Escape' }) })
    press('Delete')
    expect(board.view.getSnapshot().shapes).toHaveLength(0)
    expect(screen.getByText('Shape removed from board')).toBeTruthy()
    press('z', { metaKey: true })
    expect(board.view.getSnapshot().shapes).toHaveLength(1)
  })

  it('picks a shape type from the toolbar and draws that type (#155)', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Choose shape' })) })
    act(() => { fireEvent.click(screen.getByRole('menuitemradio', { name: 'Database' })) })
    expect(screen.queryByRole('menu', { name: 'Shapes' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Shape' }).getAttribute('aria-pressed')).toBe('true')
    const at = { pointerId: 9, button: 0, clientX: 400, clientY: 300 }
    act(() => { fireEvent.pointerDown(main(), at) })
    act(() => { fireEvent.pointerUp(main(), at) })
    expect(board.view.getSnapshot().shapes[0]).toMatchObject({ shape: 'cylinder', w: 120, h: 140 })
    // The tool returns to the Pointer but remembers the type.
    expect(screen.getByRole('button', { name: 'Shape' }).getAttribute('aria-pressed')).toBe('false')
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Choose shape' })) })
    expect(screen.getByRole('menuitemradio', { name: 'Database' }).getAttribute('aria-checked')).toBe('true')
    act(() => { fireEvent.keyDown(screen.getByRole('menu', { name: 'Shapes' }), { key: 'Escape' }) })
    expect(screen.queryByRole('menu', { name: 'Shapes' })).toBeNull()
  })

  it('deletes a note from its context menu, and Undo in the toast brings it back with its text', async () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('n', 100, 100)
    const [note] = nodesOf(board)
    act(() => { board.replicas.updatePostit(note.contentId, 'call the courier') })
    press('Escape')
    const element = container.querySelector(`[data-node-id="${note.id}"]`)!
    chooseFromMenu(element, 'Delete note')
    expect(nodesOf(board)).toHaveLength(0)
    expect(board.replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeTypeOf('number')
    const toast = screen.getByText(/Note deleted/).closest<HTMLElement>('[role="status"]')!
    expect(toast.className).toContain('board__toast')

    act(() => { fireEvent.click(within(toast).getByRole('button', { name: 'Undo' })) })
    await act(async () => undefined) // the removed component's root unmounts in a microtask
    expect(nodesOf(board)).toHaveLength(1)
    expect(board.replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeUndefined()
    expect(within(container.querySelector<HTMLElement>('.board__world')!).getByText('call the courier')).toBeTruthy()
  })

  it('removes a document from the board with its context menu', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [doc] = nodesOf(board)
    const element = container.querySelector(`[data-node-id="${doc.id}"]`)!
    chooseFromMenu(element, 'Remove from board')
    expect(nodesOf(board)).toHaveLength(0)
    expect(board.replicas.snapshot().contents.get(doc.contentId)?.archived_at).toBeUndefined()
  })

  it('moves a node by dragging', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(board)
    const element = container.querySelector(`[data-node-id="${node.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 130, clientY: 130 }) })
    act(() => { fireEvent.pointerMove(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    expect(nodesOf(board)[0]).toMatchObject({ x: node.x + 50, y: node.y + 20 })
  })

  it('shows an item of a kind from a newer build as a named placeholder that moves but offers no actions (#153)', () => {
    const board = emptyBoard()
    act(() => {
      board.scene.applyLocal([{
        recordId: 'node-teaser',
        recordType: 'node',
        set: { type: 'node', kind: 'video', content_id: 'v-launch-teaser', x: 100, y: 100, w: 240, h: 160, mode: 'minimized', z: 'a0' },
      }])
    })
    const { container } = render(<Board board={board} />)
    const element = nodeElement(container, 'node-teaser')
    expect(element.getAttribute('aria-label')).toBe('Unsupported item: video')
    expect(element.textContent).toContain('video')
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 130, clientY: 130 }) })
    act(() => { fireEvent.pointerMove(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    expect(nodesOf(board)[0]).toMatchObject({ kind: 'video', x: 150, y: 120 })
    openMenu(element)
    expect(screen.queryAllByRole('menuitem')).toEqual([])
  })

  it('resizes the selected node from its corner and edge handles', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(board)
    const element = nodeElement(container, node.id)
    // The board opens at INITIAL_VIEW: world + 120 is the screen point.
    const corner = { clientX: node.x + node.w + 120, clientY: node.y + node.h + 120 }
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, ...corner }) })
    act(() => { fireEvent.pointerMove(element, { pointerId: 1, clientX: corner.clientX + 40, clientY: corner.clientY + 30 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, clientX: corner.clientX + 40, clientY: corner.clientY + 30 }) })
    expect(nodesOf(board)[0]).toMatchObject({ x: node.x, y: node.y, w: node.w + 40, h: node.h + 30 })
    const left = { clientX: node.x + 120, clientY: node.y + 120 + 60 }
    act(() => { fireEvent.pointerDown(element, { pointerId: 2, button: 0, ...left }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 2, clientX: left.clientX - 20, clientY: left.clientY + 99 }) })
    expect(nodesOf(board)[0]).toMatchObject({ x: node.x - 20, y: node.y, w: node.w + 60, h: node.h + 30 })
  })

  it('selects with a drag on empty canvas, ⌘A, and clears with Escape', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    placeNode('d', 500, 100)
    press('Escape')
    const selected = () => container.querySelectorAll('.node[data-selected]').length
    expect(selected()).toBe(0)
    const canvas = main()
    act(() => { fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 90, clientY: 90 }) })
    act(() => { fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 140, clientY: 140 }) })
    act(() => { fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 140, clientY: 140 }) })
    expect(selected()).toBe(1)
    press('a', { metaKey: true })
    expect(selected()).toBe(2)
    press('Escape')
    expect(selected()).toBe(0)
  })

  it('toggles a doc between minimized and expanded from the context menu', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(board)[0].id)
    chooseFromMenu(element, 'Expand')
    expect(nodesOf(board)[0].mode).toBe('expanded')
    chooseFromMenu(element, 'Minimize')
    expect(nodesOf(board)[0].mode).toBe('minimized')
  })

  it('opens a minimized document in focus on double-click, and leaves an expanded editor alone', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(board)[0].id)
    fireEvent.doubleClick(element.querySelector('.node__preview')!)
    expect(document.querySelector('.focus-panel')).toBeTruthy()
    cleanup()
    const expanded = emptyBoard()
    toggleNodeMode(expanded, createNode(expanded, 'doc', { x: 100, y: 100 }))
    const second = render(<Board board={expanded} />)
    fireEvent.doubleClick(second.container.querySelector('.ProseMirror')!)
    expect(document.querySelector('.focus-panel')).toBeNull()
  })

  it('offers each node kind its own actions and closes on Escape or an outside press', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    placeNode('n', 500, 100)
    const [doc, note] = nodesOf(board)
    openMenu(nodeElement(container, doc.id))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Open in focusEnter', 'Copy link', 'RenameF2', 'ExpandSpace', 'Remove from boardDel'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu(nodeElement(container, note.id))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['EditEnter', 'Convert to document', 'Delete noteDel'])
    fireEvent.pointerDown(container.querySelector('.context-menu__backdrop')!)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('copies a document link from its menu and from the focus header (#191)', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [doc] = nodesOf(board)
    chooseFromMenu(nodeElement(container, doc.id), 'Copy link')
    expect(writeText).toHaveBeenCalledWith(`morgan://doc/${doc.contentId}`)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.doubleClick(nodeElement(container, doc.id).querySelector('.node__preview')!)
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
    await screen.findByText('Copied')
    expect(writeText).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it('renames a document in place from the menu or F2, and keeps the new title', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(board)[0].id)
    chooseFromMenu(element, 'Rename')
    const input = screen.getByRole('textbox', { name: 'Document title' })
    fireEvent.change(input, { target: { value: 'Returns policy' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.queryByRole('textbox', { name: 'Document title' })).toBeNull()
    expect(screen.getByRole('article', { name: 'Returns policy' })).toBeTruthy()
    // F2 starts it again on the selected document.
    press('F2')
    expect(screen.getByRole('textbox', { name: 'Document title' })).toHaveProperty('value', 'Returns policy')
  })

  it('renames a document from the title in focus', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    fireEvent.doubleClick(nodeElement(container, nodesOf(board)[0].id).querySelector('.node__header')!)
    const input = document.querySelector<HTMLInputElement>('.focus-panel__title')!
    fireEvent.change(input, { target: { value: 'Summer sale launch' } })
    expect(screen.getByRole('article', { name: 'Summer sale launch, in focus' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Summer sale launch' })).toBeTruthy()
  })

  it('converts a note to a document from its context menu', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('n', 100, 100)
    chooseFromMenu(nodeElement(container, nodesOf(board)[0].id), 'Convert to document')
    expect(container.querySelector('.node--doc')).toBeTruthy()
  })

  it('resets the zoom to 100% when the zoom chip is double-clicked', () => {
    const board = emptyBoard()
    rememberLeftView(board.id, { x: 0, y: 0, scale: 2.5 })
    render(<Board board={board} />)
    expect(screen.getByLabelText('Zoom').textContent).toBe('250%')
    act(() => { fireEvent.doubleClick(screen.getByLabelText('Zoom')) })
    expect(screen.getByLabelText('Zoom').textContent).toBe('100%')
  })

  it('connects two nodes with the Connection tool and edits the label', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    placeNode('d', 600, 100)
    const [a, b] = nodesOf(board)
    const first = container.querySelector(`[data-node-id="${a.id}"]`)!
    const second = container.querySelector(`[data-node-id="${b.id}"]`)!
    press('c')
    act(() => { fireEvent.pointerDown(first, { pointerId: 1, button: 0, clientX: 150, clientY: 150 }) })
    document.elementFromPoint = vi.fn(() => second)
    act(() => { fireEvent.pointerMove(first, { pointerId: 1, clientX: 400, clientY: 150 }) })
    act(() => { fireEvent.pointerUp(first, { pointerId: 1, clientX: 650, clientY: 150 }) })
    expect(edgesOf(board)).toHaveLength(1)

    press('v')
    // The line is on the canvas; the board's index lists the connection as a button.
    const edge = screen.getByRole('button', { name: /^Connection from / })
    fireEvent.doubleClick(edge)
    const input = screen.getByLabelText('Connection label')
    fireEvent.change(input, { target: { value: 'depends on' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(edgesOf(board)[0].label).toBe('depends on')
    expect(screen.getByRole('button', { name: 'Select connection depends on' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'depends on' }))
    press('Delete')
    expect(edgesOf(board)).toHaveLength(0)
  })

  it('zooms with ctrl+wheel and pans with the wheel', () => {
    render(<Board board={emptyBoard()} />)
    act(() => { fireEvent.wheel(main(), { deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 }) })
    act(() => { fireEvent.wheel(main(), { deltaX: 10, deltaY: 20 }) })
    expect(screen.getByText(/%$/)).toBeTruthy()
  })

  it('marks a node an agent is writing to with its name, and drops the mark when it stops', async () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('n', 200, 200)
    const node = nodesOf(board)[0]
    const element = nodeElement(container, node.id)
    expect(element.getAttribute('data-writer')).toBeNull()
    let writing = true
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === 'active_writers' && writing ? [{ session_id: 's', doc_id: node.contentId, target_id: 'b', writer_name: 'Ledger retry' }] : undefined)
    await waitFor(() => expect(within(element as HTMLElement).getByText('Ledger retry')).toBeTruthy(), { timeout: 3000 })
    expect(element.getAttribute('data-writer')).toBe('Ledger retry')
    expect(within(element as HTMLElement).getByRole('status').textContent).toBe('Ledger retry editing')
    writing = false
    await waitFor(() => expect(element.getAttribute('data-writer')).toBeNull(), { timeout: 3000 })
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })
})

describe('Board over the scene store', () => {
  const writes = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === 'write_board_ops')

  it('writes one batch for a whole drag, on release, and none while the pointer moves', async () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(board)
    await waitFor(() => expect(writes()).toHaveLength(1))
    vi.mocked(invoke).mockClear()
    const element = nodeElement(container, node.id)
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 130, clientY: 130 }) })
    for (let step = 1; step <= 10; step++) act(() => { fireEvent.pointerMove(element, { pointerId: 1, clientX: 130 + step * 5, clientY: 130 }) })
    await act(async () => {})
    expect(writes()).toHaveLength(0)
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 180, clientY: 130 }) })
    await waitFor(() => expect(writes()).toHaveLength(1))
    // Only the fields that changed: y did not.
    expect(writes()[0][1]).toEqual({ boardId: board.id, batchId: expect.any(String), ops: [{ recordId: node.id, recordType: 'node', set: { x: node.x + 50 } }] })
  })

  it('undoes and redoes a move with Cmd+Z and Shift+Cmd+Z, and leaves text fields their own undo', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(board)
    const element = nodeElement(container, node.id)
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    press('ArrowDown', { shiftKey: true })
    expect(nodesOf(board)[0].y).toBe(node.y + 10)
    press('z', { metaKey: true })
    expect(nodesOf(board)[0].y).toBe(node.y)
    press('z', { metaKey: true, shiftKey: true })
    expect(nodesOf(board)[0].y).toBe(node.y + 10)
    // Undo past the create archives the node, and nothing is left to undo.
    press('z', { ctrlKey: true })
    press('z', { ctrlKey: true })
    expect(nodesOf(board)).toHaveLength(0)
    expect(board.scene.get(node.id)?.fields.archived_at).toBeTypeOf('number')
    const input = document.createElement('input')
    document.body.append(input)
    act(() => { fireEvent.keyDown(input, { key: 'z', ctrlKey: true, shiftKey: true }) })
    expect(nodesOf(board)).toHaveLength(0)
    input.remove()
  })

  it('archives a new note’s content when its create is undone, and brings it back on redo', () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    placeNode('n', 100, 100)
    const [note] = nodesOf(board)
    press('Escape')
    act(() => { fireEvent.keyDown(main(), { key: 'z', metaKey: true }) })
    expect(nodesOf(board)).toHaveLength(0)
    expect(board.replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeTypeOf('number')
    press('z', { metaKey: true, shiftKey: true })
    expect(nodesOf(board)).toHaveLength(1)
    expect(board.replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeUndefined()
  })

  it('hides the removal toast when Cmd+Z undoes the removal', () => {
    const board = emptyBoard()
    const { container } = render(<Board board={board} />)
    placeNode('n', 100, 100)
    const [note] = nodesOf(board)
    press('Escape')
    chooseFromMenu(nodeElement(container, note.id), 'Delete note')
    expect(screen.getByText(/Note deleted/)).toBeTruthy()
    press('z', { metaKey: true })
    expect(nodesOf(board)).toHaveLength(1)
    expect(board.replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeUndefined()
    expect(screen.queryByText(/Note deleted/)).toBeNull()
  })

  it('rolls back an edit the core refuses and says so, until a later edit is saved', async () => {
    const board = emptyBoard()
    render(<Board board={board} />)
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'write_board_ops') throw new Error('store is read-only')
      return undefined
    })
    placeNode('d', 100, 100)
    expect(nodesOf(board)).toHaveLength(1)
    await screen.findByText('A board change could not be saved and was undone.')
    expect(nodesOf(board)).toHaveLength(0)
    vi.mocked(invoke).mockImplementation(async () => undefined)
    placeNode('n', 300, 100)
    await waitFor(() => expect(screen.queryByText(/could not be saved/)).toBeNull())
  })
})
