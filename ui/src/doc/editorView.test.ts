import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { scalar, type BoardDoc, type ContentDoc } from '../board/model'
import { BoardReplicas } from '../board/replicas'
import { uuidv7 } from '../board/uuid'
import { mountEditor } from './editorView'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

function setup() {
  const texts = ['alpha', 'beta']
  const replicas = new BoardReplicas({
    id: uuidv7(),
    doc: A.from<BoardDoc>({ meta: { title: scalar('b') }, nodes: {}, connections: {} }),
    contents: new Map<string, A.Doc<ContentDoc>>(),
  })
  const contentId = replicas.createContent('doc', 'Doc')
  replicas.changeContent(contentId, (doc) => {
    texts.forEach((text, i) => {
      doc.blocks![`b${i}`] = { order: scalar(`a${i}`), type: scalar('paragraph'), text }
    })
  })
  const element = document.createElement('div')
  document.body.append(element)
  stops.push(mountEditor({ element, replicas, contentId }), () => element.remove())
  return { replicas, contentId, element }
}

describe('mountEditor', () => {
  it('renders the blocks of the doc', () => {
    const { element } = setup()
    expect([...element.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['alpha', 'beta'])
    expect(element.querySelector('.ProseMirror')?.getAttribute('aria-label')).toBe('Document body')
  })

  it('shows a change merged into the replica, as a poll would deliver it', () => {
    const { replicas, contentId, element } = setup()
    replicas.changeContent(contentId, (doc) => A.splice(doc, ['blocks', 'b1', 'text'], 0, 0, 'MCP '))
    expect([...element.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['alpha', 'MCP beta'])
  })

  it('ignores notifications that are not a new version of its doc', () => {
    const { replicas, element } = setup()
    const before = element.querySelector('p')
    replicas.changeBoard((doc) => {
      doc.meta.title = scalar('renamed')
    })
    expect(element.querySelector('p')).toBe(before)
  })

  it('stops following the replica once unmounted', () => {
    const { replicas, contentId, element } = setup()
    stops.splice(0)[0]()
    replicas.changeContent(contentId, (doc) => A.splice(doc, ['blocks', 'b0', 'text'], 0, 0, 'late'))
    expect(element.querySelector('p')).toBeNull()
  })

  it('mounts the editable table node view and writes row and cell changes to the replica', () => {
    const { replicas, contentId, element } = setup()
    replicas.changeContent(contentId, (doc) => {
      doc.blocks!.table = { order: scalar('a2'), type: scalar('table'), rows: {} }
    })
    const table = element.querySelector('.pm-table-view')
    expect(table).not.toBeNull()
    table!.querySelector<HTMLButtonElement>('[aria-label="Add column"]')!.click()
    table!.querySelector<HTMLButtonElement>('[aria-label="Add row"]')!.click()
    const cell = table!.querySelector<HTMLInputElement>('.pm-table-view__cell')!
    cell.value = 'cell text'
    cell.dispatchEvent(new Event('input', { bubbles: true }))
    const content = replicas.snapshot().contents.get(contentId)!
    const row = Object.values((content.blocks!.table as { rows: Record<string, { cells: Record<string, string> }> }).rows)[0]
    expect(Object.values(row.cells)).toEqual(['cell text'])
  })
})
