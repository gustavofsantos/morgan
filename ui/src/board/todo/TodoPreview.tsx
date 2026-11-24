// A minimized todo list's body (#167): the first unticked items, each tickable with a click, and
// how many more there are. A list with nothing in it says so.
import { firstOpen, type TodoItem, type TodoOp } from './items'

const SHOWN = 4

export function TodoPreview({ items, run }: { items: readonly TodoItem[]; run: (op: TodoOp) => void }) {
  const open = firstOpen(items, SHOWN)
  const more = items.filter((item) => !item.checked).length - open.length
  if (items.length === 0) return <p className="todo__empty">No items yet</p>
  if (open.length === 0) return <p className="todo__empty">All done</p>
  return (
    <ul className="todo__rows todo__rows--preview">
      {open.map((item) => (
        <li key={item.id} className="todo__row" data-board-chrome>
          <button type="button" className="todo__tick" role="checkbox" aria-checked={false} aria-label={item.text || 'Empty item'} onClick={() => run({ op: 'check', id: item.id, checked: true, at: Date.now() })} />
          <span className="todo__label">{item.text || <span className="node__placeholder">Empty item</span>}</span>
        </li>
      ))}
      {more > 0 && <li className="todo__more">+{more} more</li>}
    </ul>
  )
}
