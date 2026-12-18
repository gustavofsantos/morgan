import type { Priority } from '@morgan/protocol'

import { ImportantIcon, LowIcon } from '../ui/icons'

/** The three priorities, in the order the picker shows them. */
export const PRIORITIES: { id: Priority; name: string }[] = [
  { id: 'low', name: 'Low' },
  { id: 'normal', name: 'Normal' },
  { id: 'important', name: 'Important' },
]

/** Keeps the focus where it is while a choice is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** A card's priority on its face; a normal card shows none. */
export function PriorityMark({ priority }: { priority: Priority }) {
  if (priority === 'normal') return null
  return (
    <span className={`pri ${priority}`}>
      {priority === 'important' ? <ImportantIcon /> : <LowIcon />}
      {priority === 'important' ? 'Important' : 'Low'}
    </span>
  )
}

/** Low, Normal and Important side by side; the one chosen is pressed. */
export function PriorityPicker({ value, onChange }: { value: Priority; onChange: (priority: Priority) => void }) {
  return (
    <div className="seg" role="group" aria-label="Priority">
      {PRIORITIES.map((priority) => (
        <button key={priority.id} type="button" aria-pressed={priority.id === value} className={priority.id === value ? 'on' : ''}
          onMouseDown={keepFocus} onClick={() => onChange(priority.id)}>
          {priority.name}
        </button>
      ))}
    </div>
  )
}
