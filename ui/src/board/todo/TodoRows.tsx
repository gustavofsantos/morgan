// The editable rows of a todo list (#167): a tick, the item's text, and a grip to drag it. Keys are
// decided by rowKeys.ts; the rows only translate a command into edits and caret moves.
import type { DragEvent, KeyboardEvent } from 'react'
import { uuidv7 } from '../uuid'
import { itemBefore, type TodoItem, type TodoOp } from './items'
import { rowCommand, type RowCommand } from './rowKeys'
import type { TodoUiEvent } from './todoUi'

/** What a row needs from its list: the edits it may make and the machine's state. */
export type TodoApi = {
  items: readonly TodoItem[]
  /** Every active item, ticked ones included, for dragging and keyboard moves. */
  all: readonly TodoItem[]
  focusId: string | null
  dragId: string | null
  run: (op: TodoOp) => void
  send: (event: TodoUiEvent) => void
  /** Leaves the list: the caret goes back to the board. */
  leave: () => void
}

/** Adds an empty item at the end of the list and puts the caret in it. */
export function appendItem(api: TodoApi): void {
  const id = uuidv7()
  api.run({ op: 'add', id, after: api.all.at(-1)?.id ?? null, text: '' })
  api.send({ type: 'FOCUS', id })
}

/** Applies a row command: edits through `run`, caret moves through the machine. */
export function applyRowCommand(command: RowCommand, api: TodoApi): void {
  switch (command.type) {
    case 'add': {
      const id = uuidv7()
      api.run({ op: 'add', id, after: command.after, text: '' })
      api.send({ type: 'FOCUS', id })
      return
    }
    case 'remove':
      api.run({ op: 'remove', id: command.id, at: Date.now() })
      if (command.focus) api.send({ type: 'FOCUS', id: command.focus })
      return
    case 'move':
      api.run({ op: 'move', id: command.id, after: command.after })
      api.send({ type: 'FOCUS', id: command.id })
      return
    case 'focus':
      api.send({ type: 'FOCUS', id: command.id })
      return
    case 'undo':
    case 'redo':
      api.send({ type: command.type.toUpperCase() as 'UNDO' | 'REDO' })
      return
    case 'leave':
      api.leave()
  }
}

function onKeyDown(event: KeyboardEvent<HTMLInputElement>, item: TodoItem, api: TodoApi): void {
  const { key, altKey: alt, shiftKey: shift, metaKey: meta, ctrlKey: ctrl } = event
  const command = rowCommand({ key, alt, shift, meta, ctrl }, { ...item, text: event.currentTarget.value }, api.items)
  if (!command) return
  event.preventDefault()
  // The board's own keys (Delete, Space, tools, undo) stay out while the caret is in a list.
  event.stopPropagation()
  if (command.type === 'leave') event.currentTarget.blur()
  applyRowCommand(command, api)
}

/** Drops the dragged item before `target`. */
function onDrop(event: DragEvent<HTMLLIElement>, target: TodoItem, api: TodoApi): void {
  event.preventDefault()
  const { dragId } = api
  api.send({ type: 'DRAG_END' })
  if (!dragId || dragId === target.id) return
  const others = api.all.filter((item) => item.id !== dragId)
  api.run({ op: 'move', id: dragId, after: itemBefore(others, target.id) })
}

export function TodoRow({ item, api }: { item: TodoItem; api: TodoApi }) {
  const dragging = api.dragId === item.id
  return (
    <li
      className="todo__row"
      data-checked={item.checked || undefined}
      data-dragging={dragging || undefined}
      data-board-chrome
      onDragOver={(event) => api.dragId && event.preventDefault()}
      onDrop={(event) => onDrop(event, item, api)}
    >
      <span
        className="todo__grip"
        role="img"
        aria-label="Drag to reorder"
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', item.id)
          api.send({ type: 'DRAG_START', id: item.id })
        }}
        onDragEnd={() => api.send({ type: 'DRAG_END' })}
      >
        ⋮⋮
      </span>
      <button type="button" className="todo__tick" role="checkbox" aria-checked={item.checked} aria-label={item.text || 'Empty item'} onClick={() => api.run({ op: 'check', id: item.id, checked: !item.checked, at: Date.now() })} />
      <input
        className="todo__text"
        aria-label="Item text"
        value={item.text}
        placeholder="To do"
        spellCheck
        ref={(element) => {
          if (element && api.focusId === item.id) {
            element.focus()
            api.send({ type: 'FOCUSED' })
          }
        }}
        onChange={(event) => api.run({ op: 'text', id: item.id, text: event.currentTarget.value })}
        onKeyDown={(event) => onKeyDown(event, item, api)}
      />
    </li>
  )
}

export function TodoRows({ api }: { api: TodoApi }) {
  return (
    <ul className="todo__rows" aria-label="Items" data-node-scroll>
      {api.items.map((item) => (
        <TodoRow key={item.id} item={item} api={api} />
      ))}
    </ul>
  )
}
