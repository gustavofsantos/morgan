import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, expect, it } from 'vitest'
import { scalar, type ContentDoc } from '../board/content'
import { addTableColumn, archiveTableRow, insertTableRow, moveTableRow, readTable, replaceTableCell } from './tables'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

function tableDoc() {
  return A.from<ContentDoc>({
    kind: scalar('doc'), title: 'Table',
    blocks: {
      t: {
        order: scalar('a0'), type: scalar('table'),
        columns: { explicit_b: { order: scalar('a1') }, explicit_a: { order: scalar('a0') } },
        rows: {
          late: { order: scalar('a1'), cells: { explicit_b: 'B', explicit_a: 'A', legacy: 'L' } },
          early: { order: scalar('a0'), cells: { legacy: 'old' } },
          archived: { order: scalar('a2'), archived_at: 1, cells: { hidden: 'keep' } },
        },
      },
    },
  })
}

it('reads explicit column order after legacy keys and omits archived rows', () => {
  expect(readTable(tableDoc(), 't')).toEqual({
    columns: ['hidden', 'legacy', 'explicit_a', 'explicit_b'],
    rows: [
      { id: 'early', order: 'a0', cells: { hidden: '', legacy: 'old', explicit_a: '', explicit_b: '' } },
      { id: 'late', order: 'a1', cells: { hidden: '', legacy: 'L', explicit_a: 'A', explicit_b: 'B' } },
    ],
  })
})

it('adds columns and rows, moves and archives rows, and edits cell text', () => {
  let doc = tableDoc()
  doc = A.change(doc, (draft) => { addTableColumn(draft, 't') })
  const addedColumn = readTable(doc, 't').columns.at(-1)!
  doc = A.change(doc, (draft) => { replaceTableCell(draft, 't', 'early', addedColumn, 'new value') })
  let insertedId = ''
  doc = A.change(doc, (draft) => {
    insertedId = insertTableRow(draft, 't', 'early')
  })
  const afterInsert = readTable(doc, 't')
  expect(afterInsert.rows[1].id).toBe(insertedId)
  expect(afterInsert.rows[1].cells[addedColumn]).toBe('')
  doc = A.change(doc, (draft) => moveTableRow(draft, 't', 'late', null))
  expect(readTable(doc, 't').rows.map((row) => row.id)).toEqual(['late', 'early', insertedId])
  doc = A.change(doc, (draft) => archiveTableRow(draft, 't', insertedId))
  expect(readTable(doc, 't').rows.map((row) => row.id)).toEqual(['late', 'early'])
  expect(readTable(doc, 't').rows[1].cells[addedColumn]).toBe('new value')
})

it('keeps a cell edit when a peer moves that row', () => {
  const base = tableDoc()
  const mover = A.clone(base)
  const editor = A.clone(base)
  const moved = A.change(mover, (draft) => moveTableRow(draft, 't', 'late', null))
  const edited = A.change(editor, (draft) => replaceTableCell(draft, 't', 'late', 'explicit_a', 'changed'))
  const merged = A.merge(moved, edited)
  const table = readTable(merged, 't')
  expect(table.rows.map((row) => row.id)).toEqual(['late', 'early'])
  expect(table.rows[0].cells.explicit_a).toBe('changed')
})
