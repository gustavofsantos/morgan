import * as A from '@automerge/automerge/slim'
import { isOrderKey, keyBetween } from '../board/fractional'
import { readString, scalar, type ContentDoc } from '../board/content'
import { uuidv7 } from '../board/uuid'

export type TableRow = { id: string; order: string; cells: Record<string, string> }
export type TableData = { columns: string[]; rows: TableRow[] }

type RawMap = Record<string, unknown>
type RawRow = { order?: unknown; archived_at?: unknown; cells?: unknown }
type RawColumn = { order?: unknown; archived_at?: unknown }

function map(value: unknown): RawMap {
  return typeof value === 'object' && value !== null ? value as RawMap : {}
}

function order(value: unknown): string | undefined {
  const key = readString(value)
  return key && isOrderKey(key) ? key : undefined
}

function rowEntries(table: RawMap): Array<[string, RawRow]> {
  return Object.entries(map(table.rows)).flatMap(([id, value]) => {
    if (!value || typeof value !== 'object') return []
    return [[id, value]]
  })
}

/** Reads explicit columns first by their stored order, then legacy cell keys lexically. */
export function readTable(doc: ContentDoc | undefined, tableId: string): TableData {
  const table = map(doc?.blocks?.[tableId])
  const entries = rowEntries(table)
  const columns = Object.entries(map(table.columns)).flatMap(([id, value]) => {
    if (!value || typeof value !== 'object') return []
    const entry = value as RawColumn
    const key = order(entry.order)
    return entry.archived_at == null && key ? [{ id, order: key }] : []
  }).toSorted((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
  const legacy = new Set<string>()
  for (const [, row] of entries) {
    for (const id of Object.keys(map(row.cells))) if (!columns.some((column) => column.id === id)) legacy.add(id)
  }
  const keys = [...legacy].toSorted().concat(columns.map((column) => column.id))
  const rows = entries.flatMap(([id, row]) => {
    const key = order(row.order)
    if (row.archived_at != null || !key) return []
    const rawCells = map(row.cells)
    return [{ id, order: key, cells: Object.fromEntries(keys.map((column) => [column, readString(rawCells[column]) ?? ''])) }]
  }).toSorted((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
  return { columns: keys, rows }
}

export function addTableColumn(doc: ContentDoc, tableId: string): string {
  const table = map(doc.blocks?.[tableId])
  const explicit = Object.entries(map(table.columns)).flatMap(([id, value]) => {
    const entry = value && typeof value === 'object' ? value as RawColumn : undefined
    const key = entry && entry.archived_at == null ? order(entry.order) : undefined
    return key ? [{ id, order: key }] : []
  }).toSorted((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
  const newOrder = keyBetween(explicit.at(-1)?.order ?? null, null)
  if (!newOrder) throw new Error('Could not order the table column')
  const id = uuidv7()
  const block = doc.blocks?.[tableId] as RawMap | undefined
  if (!block) throw new Error(`Table ${tableId} is missing`)
  block.columns ??= {}
  map(block.columns)[id] = { order: scalar(newOrder) }
  for (const raw of Object.values(map(block.rows))) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as RawRow
    if (row.archived_at != null) continue
    if (!row.cells || typeof row.cells !== 'object') row.cells = {}
    map(row.cells)[id] = ''
  }
  return id
}

export function insertTableRow(doc: ContentDoc, tableId: string, after: string | null = null): string {
  const data = readTable(doc, tableId)
  if (after !== null && !data.rows.some((row) => row.id === after)) throw new Error(`Table row ${after} is missing`)
  const index = after === null ? -1 : data.rows.findIndex((row) => row.id === after)
  const orderKey = keyBetween(data.rows[index]?.order ?? null, data.rows[index + 1]?.order ?? null)
  if (!orderKey) throw new Error('Could not order the table row')
  const id = uuidv7()
  const block = doc.blocks?.[tableId] as RawMap | undefined
  if (!block) throw new Error(`Table ${tableId} is missing`)
  block.rows ??= {}
  map(block.rows)[id] = { order: scalar(orderKey), cells: Object.fromEntries(data.columns.map((column) => [column, ''])) }
  return id
}

export function moveTableRow(doc: ContentDoc, tableId: string, rowId: string, after: string | null): void {
  const data = readTable(doc, tableId)
  const rows = data.rows.filter((row) => row.id !== rowId)
  if (rows.length === data.rows.length) throw new Error(`Table row ${rowId} is missing`)
  if (after === rowId) throw new Error('A table row cannot follow itself')
  const index = after === null ? -1 : rows.findIndex((row) => row.id === after)
  if (after !== null && index < 0) throw new Error(`Table row ${after} is missing`)
  const nextOrder = keyBetween(rows[index]?.order ?? null, rows[index + 1]?.order ?? null)
  if (!nextOrder) throw new Error('Could not order the table row')
  const row = map(map(doc.blocks?.[tableId]).rows)[rowId] as RawRow | undefined
  if (!row) throw new Error(`Table row ${rowId} is missing`)
  row.order = scalar(nextOrder)
}

export function archiveTableRow(doc: ContentDoc, tableId: string, rowId: string): void {
  const row = map(map(doc.blocks?.[tableId]).rows)[rowId] as RawRow | undefined
  if (!row || row.archived_at != null) throw new Error(`Table row ${rowId} is missing`)
  row.archived_at = Date.now()
}

export function replaceTableCell(doc: ContentDoc, tableId: string, rowId: string, columnId: string, text: string): void {
  A.updateText(doc, ['blocks', tableId, 'rows', rowId, 'cells', columnId], text)
}
