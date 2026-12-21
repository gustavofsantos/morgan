import { useState } from 'react'

import { Markdown } from '../markdown/Markdown'

interface Props {
  value: string
  onDone: (text: string) => void
}

/**
 * A task's description, drawn as Markdown (diagrams and equations included) like a note; a click on it, or
 * Enter, shows its source in place. Leaving the field keeps what was written, Esc too.
 */
export function Description({ value, onDone }: Props) {
  const [editing, setEditing] = useState(value.trim() === '')
  if (!editing) {
    return (
      <div className="task-page-drawn" role="button" tabIndex={0} aria-label="Edit the description"
        onClick={(event) => { if (!(event.target instanceof Element && event.target.closest('a, button') != null)) setEditing(true) }}
        onKeyDown={(event) => { if (event.key === 'Enter') setEditing(true) }}>
        <Markdown text={value} color="white" heading="" />
      </div>
    )
  }
  return (
    <textarea className="task-page-desc" aria-label="Description" defaultValue={value} placeholder="Add description…" rows={6}
      autoFocus={value.trim() !== ''}
      onBlur={(event) => {
        const text = event.currentTarget.value
        if (text !== value) onDone(text)
        if (text.trim() !== '') setEditing(false)
      }}
      onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.blur() }} />
  )
}
