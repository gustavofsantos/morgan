import type { Priority } from '@morgan/protocol'
import { useRef } from 'react'

import { PriorityPicker } from './Priority'
import type { TaskboardEvent } from './types'

interface Props {
  priority: Priority
  /** A card was just saved from here, and this is the next one. */
  chained: boolean
  send: (event: TaskboardEvent) => void
}

/** The title, and the description after it on the next lines, as one text. */
export const joined = (title: string, description: string) => (description.trim() === '' ? title : `${title}\n${description}`)

/** Keeps the field focused while a button is clicked. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/**
 * A new card: its title, an optional description and its priority. Enter adds it, Shift+Enter adds it and
 * opens the next, Esc gives up; leaving the composer adds what was written.
 */
export function Composer({ priority, chained, send }: Props) {
  const title = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const clear = () => {
    if (title.current != null) title.current.value = ''
    if (body.current != null) body.current.value = ''
    title.current?.focus()
  }
  const save = (more: boolean) => {
    send({ type: 'save', text: joined(title.current?.value ?? '', body.current?.value ?? ''), more })
    if (more) clear()
  }
  return (
    <div className="composer" role="group" aria-label="New card composer"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) save(false) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        clear()
        send({ type: 'cancelCompose' })
      }}>
      <input ref={title} className="composer-title" aria-label="New card" placeholder={chained ? 'Next card…' : 'Card title'} autoFocus
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          save(event.shiftKey)
        }} />
      <textarea ref={body} className="composer-body" aria-label="Description" placeholder="Description (optional)" rows={2}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save(false)
        }} />
      <div className="composer-bar">
        <PriorityPicker value={priority} onChange={(next) => send({ type: 'composePriority', priority: next })} />
        <span className="grow" />
        <button type="button" className="primary small" onMouseDown={keepFocus} onClick={() => save(false)}>Add card</button>
      </div>
      <p className="composer-hint">↵ add · ⇧↵ add and next · Esc cancel</p>
    </div>
  )
}
