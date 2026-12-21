import { useRef } from 'react'

import type { TaskboardEvent } from './types'

interface Props {
  /** A task was just saved from here, and this is the next one. */
  chained: boolean
  send: (event: TaskboardEvent) => void
}

/** Keeps the field focused while a button is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/**
 * A new task: its title and an optional description. Enter adds it, Shift+Enter adds it and opens the next,
 * Esc gives up; leaving the composer adds what was written.
 */
export function Composer({ chained, send }: Props) {
  const title = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const clear = () => {
    if (title.current != null) title.current.value = ''
    if (body.current != null) body.current.value = ''
    title.current?.focus()
  }
  const save = (more: boolean) => {
    send({ type: 'save', title: title.current?.value ?? '', description: body.current?.value ?? '', more })
    if (more) clear()
  }
  return (
    <div className="composer" role="group" aria-label="New task"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) save(false) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        clear()
        send({ type: 'cancelCompose' })
      }}>
      <input ref={title} className="composer-title" aria-label="Task title" placeholder={chained ? 'Next task…' : 'Task title'} autoFocus
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          save(event.shiftKey)
        }} />
      <textarea ref={body} className="composer-body" aria-label="Description" placeholder="Add description…" rows={2}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save(false) }} />
      <div className="composer-bar">
        <span className="composer-hint">↵ create · ⇧↵ create and next · Esc cancel</span>
        <span className="grow" />
        <button type="button" className="primary small" onMouseDown={keepFocus} onClick={() => save(false)}>Create</button>
      </div>
    </div>
  )
}
