import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Board } from './Board'
import { createNode } from './boardEdits'
import { scalar } from './content'
import { addThread, readThreads, wholeDraft } from './threads'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))
beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

function docBoard(blocks: Record<string, string> = {}) {
  const board = testBoard({ title: '' })
  createNode(board, 'doc', { x: 20, y: 20 })
  const node = board.view.getSnapshot().nodes[0]
  board.replicas.changeContent(node.contentId, (doc) => {
    Object.entries(blocks).forEach(([id, text], index) => { doc.blocks![id] = { order: scalar(`a${index}`), type: scalar('paragraph'), text } })
  })
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
  render(<Board board={board} />)
  fireEvent.doubleClick(screen.getByRole('article', { name: 'Untitled document' }))
  return { board, node, replicas: board.replicas }
}

describe('comments in document focus', () => {
  it('adds, replies to and resolves a document comment from the margin, and finds it again in the history', () => {
    const { replicas, node } = docBoard()
    act(() => screen.getByLabelText('Document title').focus())
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'First comment' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    expect(readThreads(replicas.snapshot().contents.get(node.contentId))[0].anchor).toEqual({ document: node.contentId })
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply' }), { target: { value: 'Reply here' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(screen.getByText('Reply here')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    expect(screen.queryByText('First comment')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Comments · 0' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show resolved' }))
    fireEvent.click(screen.getByRole('button', { name: /First comment/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(readThreads(replicas.snapshot().contents.get(node.contentId))[0].resolved).toBe(false)
  })

  it('shows an existing quote anchor and opens its card from the marker', () => {
    const { replicas, node } = docBoard()
    act(() => replicas.changeContent(node.contentId, (doc) => {
      doc.blocks!.b = { order: scalar('a0'), type: scalar('paragraph'), text: 'The quoted words' }
      addThread(doc, { document: node.contentId, block: 'b', quote: 'quoted' }, { label: 'Text', location: 'Title', excerpt: 'The quoted words' }, 'Maya: check this price')
    }))
    expect(document.querySelector('.comment-quote')?.textContent).toBe('quoted')
    expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '1 comments' }))
    expect(screen.getByRole('textbox', { name: 'Reply' })).toBeTruthy()
    expect(document.querySelector('.comment-quote--active')?.textContent).toBe('quoted')
    expect(document.querySelector('.doc-margin__slot')?.getAttribute('data-block')).toBe('b')
  })

  it('picks a block with the Comment tool, keeps its context when the block is archived', () => {
    const { replicas, node } = docBoard({ b: 'The target' })
    act(() => { window.dispatchEvent(new Event('morgan-comment-pick')) })
    expect(screen.getByText('Click the title or a block, or select text to comment.')).toBeTruthy()
    fireEvent.click(document.querySelector('[data-block-id="b"]')!)
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'On the block' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    expect(readThreads(replicas.snapshot().contents.get(node.contentId))[0].anchor).toMatchObject({ block: 'b' })
    act(() => replicas.changeContent(node.contentId, (doc) => { (doc.blocks!.b as { archived_at?: number }).archived_at = Date.now() }))
    expect(screen.getByText('Target missing')).toBeTruthy()
    expect(screen.getByText('The target')).toBeTruthy()
  })

  it('Escape steps back: the draft first, then the open thread', () => {
    const { node } = docBoard()
    act(() => { window.dispatchEvent(new CustomEvent('morgan-comment-draft', { detail: wholeDraft(node.contentId, 'Doc', null) })) })
    expect(screen.getByRole('textbox', { name: 'Comment' })).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull()
    expect(screen.getByLabelText('Document title')).toBeTruthy()
  })
})

describe('comments on a note', () => {
  function noteBoard(text = 'Check the linen price') {
    const board = testBoard({ title: 'Board' })
    createNode(board, 'postit', { x: 20, y: 20 })
    const node = board.view.getSnapshot().nodes[0]
    board.replicas.updatePostit(node.contentId, text)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    render(<Board board={board} />)
    return { board, node }
  }

  it('the Comment tool on a note drafts a comment in a popover, and the thread lives in the note', () => {
    const { board, node } = noteBoard()
    fireEvent.click(screen.getByRole('button', { name: /^Comment/ }))
    fireEvent.click(screen.getByRole('article', { name: 'Post-it: Check the linen price' }))
    expect(screen.getByRole('region', { name: 'Comments on note' })).toBeTruthy()
    expect(screen.getByText(/Note · Check the linen price/)).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Maya: is this the new price?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }))
    const [thread] = readThreads(board.replicas.snapshot().contents.get(node.contentId))
    expect(thread.anchor).toEqual({ document: node.contentId })
    expect(thread.context).toMatchObject({ label: 'Note', excerpt: 'Check the linen price' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply' }), { target: { value: 'Yes, from Monday' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(screen.getByText('Yes, from Monday')).toBeTruthy()
  })

  it('opens beside the existing comments, and Escape steps back and closes', () => {
    const { board, node } = noteBoard()
    board.replicas.changeContent(node.contentId, (doc) => {
      addThread(doc, { document: node.contentId }, { label: 'Note', location: 'Note', excerpt: 'Check the linen price' }, 'Earlier comment')
    })
    act(() => { window.dispatchEvent(new CustomEvent('morgan-note-comment', { detail: { contentId: node.contentId, nodeId: node.id } })) })
    expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Earlier comment/ }))
    expect(screen.getByRole('textbox', { name: 'Reply' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Comments on note' })).toBeNull()
  })

  it('the count marker on a note opens its comments', () => {
    const { board, node } = noteBoard()
    act(() => board.replicas.changeContent(node.contentId, (doc) => {
      addThread(doc, { document: node.contentId }, { label: 'Note', location: 'Note', excerpt: 'x' }, 'Earlier comment')
    }))
    fireEvent.click(screen.getByRole('button', { name: '1 comment' }))
    expect(screen.getByRole('region', { name: 'Comments on note' })).toBeTruthy()
  })
})
