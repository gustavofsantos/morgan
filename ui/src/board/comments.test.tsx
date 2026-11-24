import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Board } from './Board'
import { createNode } from './boardEdits'
import { scalar } from './content'
import { addThread, readThreads } from './threads'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))
beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

describe('comments in document focus', () => {
  it('posts, replies, resolves and reopens a document thread', () => {
    const board = testBoard({ title: 'Board' })
    const { replicas } = board
    createNode(board, 'doc', { x: 20, y: 20 })
    const node = board.view.getSnapshot().nodes[0]
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board board={board} />)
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
    const board = testBoard({ title: '' })
    const { replicas } = board
    createNode(board, 'doc', { x: 20, y: 20 })
    const node = board.view.getSnapshot().nodes[0]
    replicas.changeContent(node.contentId, (doc) => {
      doc.blocks!.b = { order: scalar('a0'), type: scalar('paragraph'), text: 'The quoted words' }
      addThread(doc, { document: node.contentId, block: 'b', quote: 'quoted' }, { label: 'Text', location: 'Title', excerpt: 'The quoted words' }, 'Maya: check this price')
    })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board board={board} />)
    fireEvent.doubleClick(screen.getByRole('article', { name: 'Untitled document' }))
    expect(document.querySelector('.comment-quote')?.textContent).toBe('quoted')
    fireEvent.click(screen.getByRole('button', { name: '1 comments' }))
    expect(screen.getByText('Maya: check this price')).toBeTruthy()
    expect(document.querySelector('.comment-quote--active')?.textContent).toBe('quoted')
  })

  it('creates a block thread and retains its context if the block is archived', () => {
    const board = testBoard({ title: '' })
    const { replicas } = board
    createNode(board, 'doc', { x: 20, y: 20 })
    const node = board.view.getSnapshot().nodes[0]
    replicas.changeContent(node.contentId, (doc) => { doc.blocks!.b = { order: scalar('a0'), type: scalar('paragraph'), text: 'The target' } })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board board={board} />)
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

describe('comments on a note', () => {
  function noteBoard(text = 'Check the linen price') {
    const board = testBoard({ title: 'Board' })
    createNode(board, 'postit', { x: 20, y: 20 })
    const node = board.view.getSnapshot().nodes[0]
    board.replicas.updatePostit(node.contentId, text)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
    render(<Board board={board} />)
    return { board, node }
  }

  it('the Comment tool on a note drafts a comment on it, and the thread lives in the note', () => {
    const { board, node } = noteBoard()
    fireEvent.click(screen.getByRole('button', { name: /^Comment/ }))
    fireEvent.click(screen.getByRole('article', { name: 'Post-it: Check the linen price' }))
    expect(screen.getByText(/Note · Check the linen price/)).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Maya: is this the new price?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    const [thread] = readThreads(board.replicas.snapshot().contents.get(node.contentId))
    expect(thread.anchor).toEqual({ document: node.contentId })
    expect(thread.context).toMatchObject({ label: 'Note', excerpt: 'Check the linen price' })
    expect(thread.messages.map((message) => message.body)).toEqual(['Maya: is this the new price?'])
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Yes, from Monday' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(screen.getByText('Yes, from Monday')).toBeTruthy()
  })

  it('opens the thread list when the note already has comments, and closes with Escape', () => {
    const { board, node } = noteBoard()
    board.replicas.changeContent(node.contentId, (doc) => {
      addThread(doc, { document: node.contentId }, { label: 'Note', location: 'Note', excerpt: 'Check the linen price' }, 'Earlier comment')
    })
    act(() => { window.dispatchEvent(new CustomEvent('morgan-note-comment', { detail: node.contentId })) })
    expect(screen.getByRole('button', { name: 'Comment on the whole note' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Select a target' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Note · Earlier comment/ }))
    expect(screen.getByText('Earlier comment')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByLabelText('Comments')).toBeNull()
  })
})
