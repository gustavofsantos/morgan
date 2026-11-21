import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { Board } from './Board'
import { readNodes, scalar, type BoardDoc, type ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'
import { previewLines } from '../doc/blocks'
import type * as Blocks from '../doc/blocks'

vi.mock('./automerge', () => import('../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))
// Every minimized doc card calls previewLines once per render, so its calls count card renders.
vi.mock('../doc/blocks', async (actual) => {
  const blocks = await actual<typeof Blocks>()
  return { ...blocks, previewLines: vi.fn(blocks.previewLines) }
})

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(cleanup)

describe('Board renders (#86)', () => {
  it('re-renders only the card whose content changed when a doc is edited', () => {
    const doc = A.from<BoardDoc>({ meta: { title: scalar('Board') }, nodes: {}, connections: {} })
    const replicas = new BoardReplicas({ id: uuidv7(), doc, contents: new Map<string, A.Doc<ContentDoc>>() })
    for (let index = 0; index < 20; index++) replicas.createNode('doc', index * 300, 0)
    const [first, second] = readNodes(replicas.snapshot().doc)
    replicas.createConnection(first.id, second.id)
    render(<Board replicas={replicas} />)
    const rendered = vi.mocked(previewLines)
    expect(rendered).toHaveBeenCalledTimes(20)
    rendered.mockClear()

    act(() => replicas.changeContent(first.contentId, (content) => { content.title = 'Edited' }))

    expect(rendered).toHaveBeenCalledTimes(1)
    expect(rendered.mock.calls[0][0]).toBe(replicas.snapshot().contents.get(first.contentId))
  })
})
