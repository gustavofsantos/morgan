import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { createConnection, createNode, moveNodes } from './boardEdits'
import { previewLines } from '../doc/blocks'
import type * as Blocks from '../doc/blocks'
import { NodeTags } from '../tags/NodeTags'
import { testBoard } from '../test/openBoard'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))
// Every minimized doc card calls previewLines once per render, so its calls count card renders.
vi.mock('../doc/blocks', async (actual) => {
  const blocks = await actual<typeof Blocks>()
  return { ...blocks, previewLines: vi.fn(blocks.previewLines) }
})
// Every node renders its tags once per render, whatever changed; DocPreview memoizes on content, so a move shows only here.
vi.mock('../tags/NodeTags', () => ({ NodeTags: vi.fn(() => null) }))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

/** A board with 20 documents in a row, the first two connected. */
function rowOfDocs() {
  const board = testBoard({ title: 'Summer sale launch' })
  const ids = Array.from({ length: 20 }, (_, index) => createNode(board, 'doc', { x: index * 300, y: 0 }))
  createConnection(board, { from: ids[0], to: ids[1] })
  return { board, ids }
}

describe('Board renders (#86)', () => {
  it('re-renders only the card whose content changed when a doc is edited', () => {
    const { board } = rowOfDocs()
    const [first] = board.view.getSnapshot().nodes
    render(<Board board={board} />)
    const rendered = vi.mocked(previewLines)
    expect(rendered).toHaveBeenCalledTimes(20)
    rendered.mockClear()

    act(() => board.replicas.changeContent(first.contentId, (content) => { content.title = 'Edited' }))

    expect(rendered).toHaveBeenCalledTimes(1)
    expect(rendered.mock.calls[0][0]).toBe(board.replicas.snapshot().contents.get(first.contentId))
  })

  it('re-renders only the moved node when one node moves (#178)', () => {
    const { board, ids } = rowOfDocs()
    render(<Board board={board} />)
    const tags = vi.mocked(NodeTags)
    expect(tags).toHaveBeenCalledTimes(20)
    tags.mockClear()

    act(() => moveNodes(board, [ids[5]], { x: 40, y: 0 }))

    const moved = board.view.getSnapshot().node(ids[5])
    expect(moved?.x).toBe(5 * 300 + 40)
    expect(tags).toHaveBeenCalledTimes(1)
    expect(tags.mock.calls[0][0]).toMatchObject({ contentId: moved?.contentId })
  })
})
