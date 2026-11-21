import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, expect, it } from 'vitest'
import { scalar, type BoardDoc, type ContentDoc } from '../board/model'
import { BoardReplicas } from '../board/replicas'
import { keyBetween } from '../board/fractional'
import { TableNodeView } from './TableNodeView'
import { schema } from './schema'
import { readTable } from './tables'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

function setup(doc: A.Doc<ContentDoc>) {
  const contentId = 'content'
  const board = A.from<BoardDoc>({ meta: {}, nodes: {}, connections: {} })
  const replicas = new BoardReplicas({ id: 'board', doc: board, contents: new Map([[contentId, doc]]) })
  const view = new TableNodeView(schema.nodes.table.create({ id: 't' }), replicas, contentId)
  document.body.append(view.dom)
  return { contentId, replicas, view }
}

it('renders editable keyed cells and supports adding columns and rows', () => {
  const doc = A.from<ContentDoc>({
    kind: scalar('doc'), title: 'Table',
    blocks: { t: { order: scalar('a0'), type: scalar('table'), rows: {} } },
  })
  const { replicas, view } = setup(doc)
  view.dom.querySelector<HTMLButtonElement>('[aria-label="Add column"]')!.click()
  view.update(schema.nodes.table.create({ id: 't' }))
  view.dom.querySelector<HTMLButtonElement>('[aria-label="Add row"]')!.click()
  view.update(schema.nodes.table.create({ id: 't' }))
  const table = readTable(replicas.snapshot().contents.get('content'), 't')
  expect(table.columns).toHaveLength(1)
  expect(table.rows).toHaveLength(1)
  const cell = view.dom.querySelector<HTMLInputElement>('.pm-table-view__cell')!
  cell.value = 'written'
  cell.dispatchEvent(new Event('input', { bubbles: true }))
  expect(readTable(replicas.snapshot().contents.get('content'), 't').rows[0].cells[table.columns[0]]).toBe('written')
  view.dom.remove()
})

it('keeps the focused cell mounted while a peer moves its row', () => {
  const content = A.from<ContentDoc>({
    kind: scalar('doc'), title: 'Table',
    blocks: {
      t: {
        order: scalar('a0'), type: scalar('table'), columns: { c: { order: scalar('a0') } },
        rows: {
          first: { order: scalar('a0'), cells: { c: 'first' } },
          second: { order: scalar('a1'), cells: { c: 'before' } },
        },
      },
    },
  })
  const { contentId, replicas, view } = setup(content)
  const input = view.dom.querySelector<HTMLInputElement>('[data-row-id="second"] .pm-table-view__cell')!
  input.focus()
  input.value = 'edited locally'
  input.dispatchEvent(new Event('input', { bubbles: true }))

  const peer = A.change(A.clone(content), (draft) => {
    const rows = (draft.blocks!.t as { rows: Record<string, { order: unknown }> }).rows
    rows.second.order = scalar(keyBetween(null, 'a0')!)
  })
  replicas.receive([{ docId: contentId, bytes: A.saveSince(peer, A.getHeads(content)) }])
  view.update(schema.nodes.table.create({ id: 't' }))

  expect(view.dom.querySelector('.pm-table-view__grid tbody tr')?.getAttribute('data-row-id')).toBe('second')
  expect(view.dom.querySelector('[data-row-id="second"] .pm-table-view__cell')).toBe(input)
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('edited locally')
  expect(readTable(replicas.snapshot().contents.get(contentId), 't').rows[0].cells.c).toBe('edited locally')
  view.dom.remove()
})
