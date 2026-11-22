import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Board } from './Board'
import { readNodes, scalar, type BoardDoc } from './model'
import { BoardReplicas } from './replicas'
import { addThread, readThreads } from './threads'
import { uuidv7 } from './uuid'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))
beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

describe('comments in document focus', () => {
  it('posts, replies, resolves and reopens a document thread', () => {
    const board = A.from<BoardDoc>({ meta: { title: scalar('Board') }, nodes: {}, connections: {} })
    const replicas = new BoardReplicas({ id: uuidv7(), doc: board, contents: new Map() })
    replicas.createNode('doc', 20, 20)
    const node = readNodes(replicas.snapshot().doc)[0]
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board replicas={replicas} />)
    fireEvent.doubleClick(screen.getByRole('article', { name: 'Untitled document' }))
    fireEvent.click(screen.getByRole('button', { name: 'Comments · 0' }))
    fireEvent.click(screen.getByRole('button', { name: 'Comment on the whole document' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'First comment' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    expect(readThreads(replicas.snapshot().contents.get(node.contentId))[0].anchor).toEqual({ document: node.contentId })
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Reply here' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(screen.getByText('Reply here')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByText(/Document · First comment/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show resolved' }))
    fireEvent.click(screen.getByRole('button', { name: /Document · First comment/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(readThreads(replicas.snapshot().contents.get(node.contentId))[0].resolved).toBe(false)
  })

  it('shows an existing quote anchor and opens its thread from the marker', () => {
    const replicas = new BoardReplicas({ id: uuidv7(), doc: A.from<BoardDoc>({ meta: {}, nodes: {}, connections: {} }), contents: new Map() })
    replicas.createNode('doc', 20, 20)
    const node = readNodes(replicas.snapshot().doc)[0]
    replicas.changeContent(node.contentId, (doc) => {
      doc.blocks!.b = { order: scalar('a0'), type: scalar('paragraph'), text: 'The quoted words' }
      addThread(doc, { document: node.contentId, block: 'b', quote: 'quoted' }, { label: 'Text', location: 'Title', excerpt: 'The quoted words' }, 'Maya: check this price')
    })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board replicas={replicas} />)
    fireEvent.doubleClick(screen.getByRole('article', { name: 'Untitled document' }))
    expect(document.querySelector('.comment-quote')?.textContent).toBe('quoted')
    fireEvent.click(screen.getByRole('button', { name: '1 comments' }))
    expect(screen.getByText('Maya: check this price')).toBeTruthy()
    expect(document.querySelector('.comment-quote--active')?.textContent).toBe('quoted')
  })

  it('creates a block thread and retains its context if the block is archived', () => {
    const replicas = new BoardReplicas({ id: uuidv7(), doc: A.from<BoardDoc>({ meta: {}, nodes: {}, connections: {} }), contents: new Map() })
    replicas.createNode('doc', 20, 20)
    const node = readNodes(replicas.snapshot().doc)[0]
    replicas.changeContent(node.contentId, (doc) => { doc.blocks!.b = { order: scalar('a0'), type: scalar('paragraph'), text: 'The target' } })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board replicas={replicas} />)
    fireEvent.doubleClick(screen.getByRole('article', { name: 'Untitled document' }))
    fireEvent.click(screen.getByRole('button', { name: 'Comments · 0' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select a target' }))
    fireEvent.click(document.querySelector('[data-block-id="b"]')!)
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'On the block' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    act(() => replicas.changeContent(node.contentId, (doc) => { (doc.blocks!.b as { archived_at?: number }).archived_at = Date.now() }))
    expect(screen.getByText('Target missing')).toBeTruthy()
    expect(screen.getByText('The target')).toBeTruthy()
  })
})
