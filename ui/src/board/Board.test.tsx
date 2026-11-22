import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { readConnections, readNodes, scalar, type BoardDoc, type ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'
import { rememberLeftView } from './viewport'
import { invoke } from '@tauri-apps/api/core'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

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
      doc.blocks!.a = { order: scalar('a0'), type: scalar('heading'), text: 'Launch checklist', attrs: { level: 1 } }
      doc.blocks!.b = { order: scalar('a1'), type: scalar('paragraph'), text: 'Photos first, then prices' }
    })
    render(<Board replicas={replicas} />)
    expect(screen.getByText('Launch checklist')).toBeTruthy()
    expect(screen.getByText('Photos first, then prices')).toBeTruthy()
  })

  it('mounts a live editor when a doc is expanded and removes it when minimized', () => {
    const replicas = emptyBoard()
    const id = replicas.createNode('doc', 100, 100)
    const contentId = nodesOf(replicas).find((node) => node.id === id)!.contentId
    replicas.changeContent(contentId, (doc) => {
      doc.blocks!.a = { order: scalar('a0'), type: scalar('paragraph'), text: 'Live text' }
    })
    const { container } = render(<Board replicas={replicas} />)
    expect(document.querySelector('.ProseMirror')).toBeNull()
    chooseFromMenu(nodeElement(container, id), 'Expand')
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('Live text')
    // An edit made elsewhere (MCP, a poll) shows in the open editor.
    act(() => replicas.changeContent(contentId, (doc) => A.splice(doc, ['blocks', 'a', 'text'], 0, 0, 'MCP: ')))
    expect(document.querySelector('.ProseMirror')?.textContent).toBe('MCP: Live text')
    chooseFromMenu(nodeElement(container, id), 'Minimize')
    expect(document.querySelector('.ProseMirror')).toBeNull()
  })

  it('keeps the expanded and focus views open while document content arrives', () => {
    const source = emptyBoard()
    const id = source.createNode('doc', 100, 100)
    source.toggleNodeMode(id)
    const [node] = nodesOf(source)
    const content = source.snapshot().contents.get(node.contentId)!
    const replicas = new BoardReplicas({ ...source.snapshot(), contents: new Map() })
    const { container } = render(<Board replicas={replicas} />)
    fireEvent.doubleClick(nodeElement(container, node.id).querySelector('.node__header')!)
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

  it('places a session with the S tool: creates it in the store, shows the orb and selects it', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'create_session') return { id: 'session-1', title: 'New session', state: 'idle' }
      if (command === 'session_summaries') return [{ id: 'session-1', title: 'New session', state: 'running' }]
      return undefined
    })
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    expect(screen.getByRole('button', { name: 'Agent session' })).toBeTruthy()
    press('s')
    await act(async () => { fireEvent.click(board(), { clientX: 200, clientY: 200 }) })
    const [node] = nodesOf(replicas)
    expect(node).toMatchObject({ kind: 'session', contentId: 'session-1' })
    expect(replicas.snapshot().contents.size).toBe(0)
    const orb = await screen.findByRole('button', { name: 'New session, Running' })
    expect(orb.getAttribute('aria-expanded')).toBe('false')
    expect(nodeElement(container, node.id)).toBe(orb)
    expect(orb.hasAttribute('data-selected')).toBe(true)
    // Space leaves a session at its one size; the context menu offers only removal.
    press(' ')
    expect(nodesOf(replicas)[0]).toMatchObject({ mode: 'minimized', w: 148, h: 136 })
    openMenu(orb)
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([expect.stringMatching(/^Remove from board/)])
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })

  it('places nothing when the session cannot be created', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'create_session') throw new Error('store is locked')
      return undefined
    })
    const replicas = emptyBoard()
    render(<Board replicas={replicas} />)
    press('s')
    await act(async () => { fireEvent.click(board(), { clientX: 200, clientY: 200 }) })
    expect(nodesOf(replicas)).toHaveLength(0)
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })

  it('edits a new post-it and stores its text', () => {
    const replicas = emptyBoard()
    render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    const input = screen.getByLabelText('Post-it text')
    fireEvent.change(input, { target: { value: 'Restock the linen napkins' } })
    expect(replicas.snapshot().contents.size).toBe(1)
    expect([...replicas.snapshot().contents.values()][0].text).toBe('Restock the linen napkins')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByLabelText('Post-it text')).toBeNull()
    expect(screen.getByText('Restock the linen napkins')).toBeTruthy()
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

  it('deletes a note from its context menu, and Undo in the toast brings it back with its text', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    const [note] = nodesOf(replicas)
    act(() => { replicas.updatePostit(note.contentId, 'call the courier') })
    press('Escape')
    const element = container.querySelector(`[data-node-id="${note.id}"]`)!
    chooseFromMenu(element, 'Delete note')
    expect(nodesOf(replicas)).toHaveLength(0)
    expect(replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeTypeOf('number')
    const toast = screen.getByText(/Note deleted/).closest<HTMLElement>('[role="status"]')!
    expect(toast.className).toContain('board__toast')

    act(() => { fireEvent.click(within(toast).getByRole('button', { name: 'Undo' })) })
    expect(nodesOf(replicas)).toHaveLength(1)
    expect(replicas.snapshot().contents.get(note.contentId)?.archived_at).toBeUndefined()
    expect(screen.getByText('call the courier')).toBeTruthy()
  })

  it('removes a document from the board with its context menu', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const [doc] = nodesOf(replicas)
    const element = container.querySelector(`[data-node-id="${doc.id}"]`)!
    chooseFromMenu(element, 'Remove from board')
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

  it('toggles a doc between minimized and expanded from the context menu', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(replicas)[0].id)
    chooseFromMenu(element, 'Expand')
    expect(nodesOf(replicas)[0].mode).toBe('expanded')
    chooseFromMenu(element, 'Minimize')
    expect(nodesOf(replicas)[0].mode).toBe('minimized')
  })

  it('opens a minimized document in focus on double-click, and leaves an expanded editor alone', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(replicas)[0].id)
    fireEvent.doubleClick(element.querySelector('.node__preview')!)
    expect(document.querySelector('.focus-panel')).toBeTruthy()
    cleanup()
    const expanded = emptyBoard()
    expanded.toggleNodeMode(expanded.createNode('doc', 100, 100))
    const second = render(<Board replicas={expanded} />)
    fireEvent.doubleClick(second.container.querySelector('.ProseMirror')!)
    expect(document.querySelector('.focus-panel')).toBeNull()
  })

  it('offers each node kind its own actions and closes on Escape or an outside press', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    placeNode('n', 500, 100)
    const [doc, note] = nodesOf(replicas)
    openMenu(nodeElement(container, doc.id))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Open in focusEnter', 'RenameF2', 'ExpandSpace', 'Remove from boardDel'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu(nodeElement(container, note.id))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['EditEnter', 'Convert to document', 'Delete noteDel'])
    fireEvent.pointerDown(container.querySelector('.context-menu__backdrop')!)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renames a document in place from the menu or F2, and keeps the new title', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    const element = nodeElement(container, nodesOf(replicas)[0].id)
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
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('d', 100, 100)
    fireEvent.doubleClick(nodeElement(container, nodesOf(replicas)[0].id).querySelector('.node__header')!)
    const input = document.querySelector<HTMLInputElement>('.focus-panel__title')!
    fireEvent.change(input, { target: { value: 'Summer sale launch' } })
    expect(screen.getByRole('article', { name: 'Summer sale launch, in focus' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Summer sale launch' })).toBeTruthy()
  })

  it('shows a placement preview with the node tool active, at the size a click would create', () => {
    // The board repaints in a frame; id 0 keeps its "frame pending" flag clear under a synchronous mock.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0 })
    const { container } = render(<Board replicas={emptyBoard()} />)
    const ghost = container.querySelector<HTMLElement>('.board__ghost')!
    expect(ghost.hidden).toBe(true)
    press('d')
    act(() => { fireEvent.pointerMove(board(), { pointerId: 1, clientX: 200, clientY: 150 }) })
    expect(ghost.hidden).toBe(false)
    expect(ghost.dataset.kind).toBe('doc')
    expect(ghost.style.transform).toBe('translate(200px, 150px)')
    expect(ghost.style.width).toBe('290px')
    press('n')
    expect(ghost.dataset.kind).toBe('postit')
    expect(ghost.style.width).toBe('180px')
    act(() => { fireEvent.pointerLeave(board()) })
    expect(ghost.hidden).toBe(true)
    press('v')
    act(() => { fireEvent.pointerMove(board(), { pointerId: 1, clientX: 200, clientY: 150 }) })
    expect(ghost.hidden).toBe(true)
  })

  it('converts a note to a document from its context menu', () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('n', 100, 100)
    chooseFromMenu(nodeElement(container, nodesOf(replicas)[0].id), 'Convert to document')
    expect(container.querySelector('.node--doc')).toBeTruthy()
  })

  it('resets the zoom to 100% when the zoom chip is double-clicked', () => {
    const replicas = emptyBoard()
    rememberLeftView(replicas.snapshot().id, { x: 0, y: 0, scale: 2.5 })
    render(<Board replicas={replicas} />)
    expect(screen.getByLabelText('Zoom').textContent).toBe('250%')
    act(() => { fireEvent.doubleClick(screen.getByLabelText('Zoom')) })
    expect(screen.getByLabelText('Zoom').textContent).toBe('100%')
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

  it('marks a node an agent is writing to with its name, and drops the mark when it stops', async () => {
    const replicas = emptyBoard()
    const { container } = render(<Board replicas={replicas} />)
    placeNode('n', 200, 200)
    const node = nodesOf(replicas)[0]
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
