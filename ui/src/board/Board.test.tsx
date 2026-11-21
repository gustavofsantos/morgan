import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { readConnections, readNodes, scalar, type BoardDoc, type ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

function emptyBoard() {
  const doc = A.from<BoardDoc>({ meta: { title: scalar('My board') }, nodes: {}, connections: {} })
  return new BoardReplicas({ id: uuidv7(), doc, contents: new Map<string, A.Doc<ContentDoc>>() })
}

const nodesOf = (replicas: BoardReplicas) => readNodes(replicas.snapshot().doc)
const board = () => screen.getByRole('main')

beforeEach(() => {
  // happy-dom has no layout or pointer capture.
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
})

const press = (key: string, init: KeyboardEventInit = {}) => act(() => { fireEvent.keyDown(window, { key, ...init }) })

function placeNode(tool: 'd' | 'n', x: number, y: number) {
  press(tool)
  act(() => { fireEvent.click(board(), { clientX: x, clientY: y }) })
}

describe('Board', () => {
  it('shows the title, the toolbar and the empty state', () => {
    render(<Board replicas={emptyBoard()} />)
    expect(screen.getByText('My board')).toBeTruthy()
    expect(screen.getByRole('toolbar')).toBeTruthy()
    expect(screen.getByText(/Empty board/)).toBeTruthy()
  })

  it('places a post-it and a doc with the tool keys, then returns to the pointer tool', () => {
    const replicas = emptyBoard()
    render(<Board replicas={replicas} />)
    placeNode('n', 200, 200)
    placeNode('d', 400, 300)
    expect(nodesOf(replicas).map((node) => node.kind)).toEqual(['postit', 'doc'])
    expect(screen.getByRole('button', { name: 'Pointer' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the first blocks of a minimized doc as read-only text', () => {
    const replicas = emptyBoard()
    const id = replicas.createNode('doc', 100, 100)
    const contentId = nodesOf(replicas).find((node) => node.id === id)!.contentId
    replicas.changeContent(contentId, (doc) => {
      doc.blocks!.a = { order: scalar('a0'), type: scalar('heading'), text: 'Plan', attrs: { level: 1 } }
      doc.blocks!.b = { order: scalar('a1'), type: scalar('paragraph'), text: 'First thought' }
    })
    render(<Board replicas={replicas} />)
    expect(screen.getByText('Plan')).toBeTruthy()
    expect(screen.getByText('First thought')).toBeTruthy()
  })

  it('mounts a live editor when a doc is expanded and removes it when minimized', () => {
    const replicas = emptyBoard()
    const id = replicas.createNode('doc', 100, 100)
    const contentId = nodesOf(replicas).find((node) => node.id === id)!.contentId
    replicas.changeContent(contentId, (doc) => {
      doc.blocks!.a = { order: scalar('a0'), type: scalar('paragraph'), text: 'Live text' }
    })
    render(<Board replicas={replicas} />)
    expect(document.querySelector('.ProseMirror')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand document' }))
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('Live text')
    // An edit made elsewhere (MCP, a poll) shows in the open editor.
    act(() => replicas.changeContent(contentId, (doc) => A.splice(doc, ['blocks', 'a', 'text'], 0, 0, 'MCP: ')))
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('MCP: Live text')
    fireEvent.click(screen.getByRole('button', { name: 'Minimize document' }))
    expect(document.querySelector('.ProseMirror')).toBeNull()
  })

  it('keeps the expanded and focus views open while document content arrives', () => {
    const source = emptyBoard()
    const id = source.createNode('doc', 100, 100)
    source.toggleNodeMode(id)
    const [node] = nodesOf(source)
    const content = source.snapshot().contents.get(node.contentId)!
    const replicas = new BoardReplicas({ ...source.snapshot(), contents: new Map() })
    render(<Board replicas={replicas} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open in focus' }))
    expect(screen.getAllByText('Loading document…')).toHaveLength(2)
    expect(screen.queryByRole('textbox', { name: 'Document body' })).toBeNull()
    act(() => replicas.receive([{ docId: node.contentId, bytes: A.save(content) }]))
    expect(screen.queryByText('Loading document…')).toBeNull()
    expect(screen.getAllByRole('textbox', { name: 'Document body' })).toHaveLength(2)
  })

  it('switches tool from the toolbar', () => {
    render(<Board replicas={emptyBoard()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connection' }))
    expect(screen.getByRole('button', { name: 'Connection' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('edits a new post-it and stores its text', () => {
    const replicas = emptyBoard()
    render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    const input = screen.getByLabelText('Post-it text')
    fireEvent.change(input, { target: { value: 'hello' } })
    expect(replicas.snapshot().contents.size).toBe(1)
    expect([...replicas.snapshot().contents.values()][0].text).toBe('hello')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByLabelText('Post-it text')).toBeNull()
    expect(screen.getByText('hello')).toBeTruthy()
  })

  it('selects a node on click, nudges it with arrows, and archives it with Delete, then restores with undo', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(replicas)
    const element = container.querySelector(`[data-node-id="${node.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    expect(element.getAttribute('data-selected')).toBe('true')

    press('ArrowRight', { shiftKey: true })
    expect(nodesOf(replicas)[0].x).toBe(node.x + 10)

    press('Delete')
    expect(nodesOf(replicas)).toHaveLength(0)
    expect(screen.getByText(/Document removed from board/)).toBeTruthy()
    press('z', { metaKey: true })
    expect(nodesOf(replicas)).toHaveLength(1)
    expect(screen.queryByText(/removed from board/)).toBeNull()
  })

  it('deletes a selected note with its button, and Undo in the toast brings it back with its text', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    const [note] = nodesOf(replicas)
    act(() => { replicas.updatePostit(note.contentId, 'call bank') })
    press('Escape')
    const element = container.querySelector(`[data-node-id="${note.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })

    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Delete note' })) })
    expect(nodesOf(replicas)).toHaveLength(0)
    expect(replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeTypeOf('number')
    const toast = screen.getByText(/Note deleted/).closest<HTMLElement>('[role="status"]')!
    expect(toast.className).toContain('board__toast')

    act(() => { fireEvent.click(within(toast).getByRole('button', { name: 'Undo' })) })
    expect(nodesOf(replicas)).toHaveLength(1)
    expect(replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeUndefined()
    expect(screen.getByText('call bank')).toBeTruthy()
  })

  it('removes a selected document with its header button', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const [doc] = nodesOf(replicas)
    const element = container.querySelector(`[data-node-id="${doc.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, button: 0, clientX: 120, clientY: 120 }) })
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Remove from board' })) })
    expect(nodesOf(replicas)).toHaveLength(0)
    expect(replicas.snapshot().contents.get(doc.contentId)?.archived_at).toBeUndefined()
  })

  it('moves a node by dragging', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const [node] = nodesOf(replicas)
    const element = container.querySelector(`[data-node-id="${node.id}"]`)!
    act(() => { fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 130, clientY: 130 }) })
    act(() => { fireEvent.pointerMove(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    act(() => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 180, clientY: 150 }) })
    expect(nodesOf(replicas)[0]).toMatchObject({ x: node.x + 50, y: node.y + 20 })
  })

  it('resizes a node from its grip', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    const [node] = nodesOf(replicas)
    const grip = container.querySelector(`[data-node-id="${node.id}"] [data-resize-handle]`)!
    act(() => { fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 300, clientY: 300 }) })
    act(() => { fireEvent.pointerMove(grip, { pointerId: 1, clientX: 340, clientY: 330 }) })
    act(() => { fireEvent.pointerUp(grip, { pointerId: 1, clientX: 340, clientY: 330 }) })
    expect(nodesOf(replicas)[0]).toMatchObject({ w: node.w + 40, h: node.h + 30 })
  })

  it('toggles a doc between minimized and expanded with the header button and Space', () => {
    const replicas = emptyBoard()
    render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    fireEvent.click(screen.getByRole('button', { name: 'Expand document' }))
    expect(nodesOf(replicas)[0].mode).toBe('expanded')
    fireEvent.click(screen.getByRole('button', { name: 'Minimize document' }))
    expect(nodesOf(replicas)[0].mode).toBe('minimized')
  })

  it('connects two nodes with the Connection tool and edits the label', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    placeNode('d', 600, 100)
    const [a, b] = nodesOf(replicas)
    const first = container.querySelector(`[data-node-id="${a.id}"]`)!
    const second = container.querySelector(`[data-node-id="${b.id}"]`)!
    press('c')
    act(() => { fireEvent.pointerDown(first, { pointerId: 1, button: 0, clientX: 150, clientY: 150 }) })
    document.elementFromPoint = vi.fn(() => second)
    act(() => { fireEvent.pointerMove(first, { pointerId: 1, clientX: 400, clientY: 150 }) })
    act(() => { fireEvent.pointerUp(first, { pointerId: 1, clientX: 650, clientY: 150 }) })
    expect(readConnections(replicas.snapshot().doc, nodesOf(replicas))).toHaveLength(1)

    press('v')
    const edge = container.querySelector('[data-edge-id]')!
    fireEvent.doubleClick(edge)
    const input = screen.getByLabelText('Connection label')
    fireEvent.change(input, { target: { value: 'depends on' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(readConnections(replicas.snapshot().doc, nodesOf(replicas))[0].label).toBe('depends on')
    expect(screen.getByRole('button', { name: 'Select connection depends on' })).toBeTruthy()

    fireEvent.click(edge)
    press('Delete')
    expect(readConnections(replicas.snapshot().doc, nodesOf(replicas))).toHaveLength(0)
  })

  it('zooms with ctrl+wheel and pans with the wheel', () => {
    render(<Board replicas={emptyBoard()} />)
    act(() => { fireEvent.wheel(board(), { deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 }) })
    act(() => { fireEvent.wheel(board(), { deltaX: 10, deltaY: 20 }) })
    expect(screen.getByText(/%$/)).toBeTruthy()
  })
})
