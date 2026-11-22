import type { Node as PMNode } from 'prosemirror-model'
import type { NodeView } from 'prosemirror-view'
import type { BoardReplicas } from '../board/replicas'
import type { ContentDoc } from '../board/content'
import { archiveTableRow, addTableColumn, insertTableRow, moveTableRow, readTable, replaceTableCell } from './tables'

type RowElements = { element: HTMLTableRowElement; cells: Map<string, HTMLInputElement>; actions: HTMLTableCellElement; up: HTMLButtonElement; down: HTMLButtonElement }

/** Native keyed controls keep a focused cell mounted while remote row order changes arrive. */
export class TableNodeView implements NodeView {
  readonly dom: HTMLDivElement
  private readonly toolbar: HTMLDivElement
  private readonly addColumnButton: HTMLButtonElement
  private readonly addRowButton: HTMLButtonElement
  private readonly table: HTMLTableElement
  private readonly head: HTMLTableSectionElement
  private readonly body: HTMLTableSectionElement
  private readonly empty: HTMLParagraphElement
  private rows = new Map<string, RowElements>()
  private node: PMNode
  private readonly replicas: BoardReplicas
  private readonly contentId: string
  private readonly unsubscribe: () => void

  constructor(node: PMNode, replicas: BoardReplicas, contentId: string) {
    this.node = node
    this.replicas = replicas
    this.contentId = contentId
    this.dom = document.createElement('div')
    this.dom.className = 'pm-table-view'
    this.dom.dataset.blockId = String(node.attrs.id ?? '')
    this.dom.contentEditable = 'false'
    this.toolbar = document.createElement('div')
    this.toolbar.className = 'pm-table-view__toolbar'
    this.addColumnButton = button('Add column', () => this.change((draft) => addTableColumn(draft, this.tableId)))
    this.addRowButton = button('Add row', () => this.change((draft) => { insertTableRow(draft, this.tableId, this.lastRowId()) }))
    this.toolbar.append(this.addColumnButton, this.addRowButton)
    this.table = document.createElement('table')
    this.table.className = 'pm-table-view__grid'
    this.head = document.createElement('thead')
    this.body = document.createElement('tbody')
    this.table.append(this.head, this.body)
    this.empty = document.createElement('p')
    this.empty.className = 'pm-table-view__empty'
    this.empty.textContent = 'No rows yet. Add a row to start.'
    this.dom.append(this.toolbar, this.table, this.empty)
    this.render()
    this.unsubscribe = replicas.subscribeContent(contentId, () => this.render())
  }

  private get tableId(): string { return String(this.node.attrs.id ?? '') }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.dom.dataset.blockId = this.tableId
    this.render()
    return true
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Element && !!event.target.closest('input, button')
  }

  ignoreMutation(): boolean { return true }

  destroy(): void { this.unsubscribe() }

  private read() {
    return readTable(this.replicas.snapshot().contents.get(this.contentId), this.tableId)
  }

  private change(change: (draft: ContentDoc) => void) {
    this.replicas.changeContent(this.contentId, change)
  }

  private lastRowId(): string | null { return this.read().rows.at(-1)?.id ?? null }

  private render() {
    const activeInput = document.activeElement instanceof HTMLInputElement && this.dom.contains(document.activeElement)
      ? document.activeElement
      : null
    const selectionStart = activeInput?.selectionStart ?? null
    const selectionEnd = activeInput?.selectionEnd ?? null
    const { columns, rows } = this.read()
    this.table.hidden = columns.length === 0 || rows.length === 0
    this.empty.hidden = columns.length !== 0 && rows.length !== 0
    this.empty.textContent = columns.length === 0 ? 'No columns yet. Add a column to start.' : 'No rows yet. Add a row to start.'
    this.addColumnButton.disabled = false
    this.renderHead(columns)
    const visible = new Set(rows.map((row) => row.id))
    for (const [id, row] of this.rows) {
      if (visible.has(id)) continue
      row.element.remove()
      this.rows.delete(id)
    }
    for (const [index, row] of rows.entries()) {
      const elements = this.rows.get(row.id) ?? this.createRow(row.id)
      this.rows.set(row.id, elements)
      elements.up.disabled = index === 0
      elements.down.disabled = index === rows.length - 1
      elements.up.textContent = 'Up'
      elements.down.textContent = 'Down'
      elements.up.setAttribute('aria-label', `Move row ${index + 1} up`)
      elements.down.setAttribute('aria-label', `Move row ${index + 1} down`)
      const archive = elements.actions.querySelector<HTMLButtonElement>('[data-archive-row]')
      archive?.setAttribute('aria-label', `Archive row ${index + 1}`)
      for (const column of columns) {
        const input = elements.cells.get(column) ?? this.createCell(row.id, column)
        elements.cells.set(column, input)
        input.setAttribute('aria-label', `Row ${index + 1}, column ${columns.indexOf(column) + 1}`)
        if (input.value !== row.cells[column] && document.activeElement !== input) input.value = row.cells[column]
        const cell = input.closest('td')
        if (cell) elements.element.insertBefore(cell, elements.actions)
      }
      for (const [column, input] of elements.cells) {
        if (columns.includes(column)) continue
        input.parentElement?.remove()
        elements.cells.delete(column)
      }
      const current = this.body.children[index]
      if (current !== elements.element) this.body.insertBefore(elements.element, current ?? null)
    }
    if (activeInput && document.activeElement !== activeInput) {
      activeInput.focus()
      if (selectionStart !== null && selectionEnd !== null) activeInput.setSelectionRange(selectionStart, selectionEnd)
    }
  }

  private renderHead(columns: readonly string[]) {
    const row = document.createElement('tr')
    for (const [index] of columns.entries()) {
      const cell = document.createElement('th')
      cell.scope = 'col'
      cell.textContent = `Column ${index + 1}`
      row.append(cell)
    }
    row.append(document.createElement('th'))
    this.head.replaceChildren(row)
  }

  private createRow(id: string): RowElements {
    const element = document.createElement('tr')
    element.dataset.rowId = id
    const up = button(`Move row ${id} up`, () => {
      const current = this.read().rows
      const index = current.findIndex((row) => row.id === id)
      if (index < 0) return
      this.change((draft) => moveTableRow(draft, this.tableId, id, current[index - 2]?.id ?? null))
    })
    const down = button(`Move row ${id} down`, () => {
      const current = this.read().rows
      const index = current.findIndex((row) => row.id === id)
      if (index < 0 || index + 1 >= current.length) return
      this.change((draft) => moveTableRow(draft, this.tableId, id, current[index + 1].id))
    })
    const actions = document.createElement('td')
    actions.className = 'pm-table-view__row-actions'
    const archive = button(`Archive row ${id}`, () => this.change((draft) => archiveTableRow(draft, this.tableId, id)))
    archive.dataset.archiveRow = ''
    actions.append(up, down, archive)
    element.append(actions)
    return { element, cells: new Map(), actions, up, down }
  }

  private createCell(rowId: string, columnId: string): HTMLInputElement {
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'pm-table-view__cell'
    input.setAttribute('aria-label', `Row cell`)
    input.addEventListener('input', () => this.change((draft) => replaceTableCell(draft, this.tableId, rowId, columnId, input.value)))
    const cell = document.createElement('td')
    cell.append(input)
    return input
  }
}

function button(label: string, click: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'pm-table-view__button'
  element.textContent = label
  element.setAttribute('aria-label', label)
  element.addEventListener('click', click)
  return element
}
