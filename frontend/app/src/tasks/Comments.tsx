import type { Author, Comment } from '@morgan/protocol'
import { useState } from 'react'

import { Markdown } from '../markdown/Markdown'
import { PencilIcon, TrashIcon } from '../ui/icons'
import { ago } from '../ui/time'
import type { TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

const who = (author: Author) => (author.kind === 'person' ? 'You' : author.name)

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase()

/** ⌘Enter sends what is written, Esc gives up. */
function Writing({ value, label, onSave, onCancel }: { value: string; label: string; onSave: (body: string) => void; onCancel?: () => void }) {
  const [body, setBody] = useState(value)
  const save = () => {
    if (body.trim() === '') return
    onSave(body)
    setBody('')
  }
  return (
    <div className="composer comment-writing">
      <textarea aria-label={label} placeholder="Leave a comment…" rows={value === '' ? 2 : 4} value={body} autoFocus={onCancel != null}
        onChange={(event) => setBody(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            save()
          }
          if (event.key === 'Escape' && onCancel != null) onCancel()
        }} />
      <div className="composer-bar">
        <span className="composer-hint">⌘↵ {onCancel == null ? 'comment' : 'save'}</span>
        <span className="grow" />
        {onCancel == null ? null : <button type="button" className="chip" onClick={onCancel}>Cancel</button>}
        <button type="button" className="primary small" disabled={body.trim() === ''} onClick={save}>{onCancel == null ? 'Comment' : 'Save'}</button>
      </div>
    </div>
  )
}

/** One comment: who wrote it and when, its Markdown, and Edit (its author) or Delete (the person, or its agent). */
function Entry({ comment, editing, onEdit, send }: { comment: Comment; editing: boolean; onEdit: (id: string | null) => void; send: Send }) {
  const name = who(comment.author)
  const mine = comment.author.kind === 'person'
  return (
    <li className="comment" aria-label={`${name}'s comment`}>
      <header className="comment-head">
        <span className={mine ? 'avatar person' : 'avatar agent'} aria-hidden="true">{initials(name)}</span>
        <b>{name}</b>
        <span className="comment-time">{ago(comment.createdAt)}{comment.editedAt == null ? '' : ' · edited'}</span>
        <span className="grow" />
        {mine && !editing ? (
          <button type="button" className="icon-button small" aria-label="Edit comment" onClick={() => onEdit(comment.id)}><PencilIcon /></button>
        ) : null}
        <button type="button" className="icon-button small" aria-label="Delete comment" onClick={() => send({ type: 'removeComment', id: comment.id })}><TrashIcon /></button>
      </header>
      {editing ? (
        <Writing value={comment.body} label="Edit comment" onCancel={() => onEdit(null)}
          onSave={(body) => {
            send({ type: 'editComment', id: comment.id, body })
            onEdit(null)
          }} />
      ) : (
        <div className="comment-body"><Markdown text={comment.body} color="white" heading="" /></div>
      )}
    </li>
  )
}

/**
 * A task's comments, as Linear's activity: oldest first, then the box to leave one. A comment wakes
 * nobody; agents comment through the MCP and their comments show here with their names.
 */
export function Comments({ comments, send }: { comments: Comment[]; send: Send }) {
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <section className="comments" aria-label="Comments">
      <h3 className="comments-title">Comments{comments.length === 0 ? '' : ` · ${comments.length}`}</h3>
      {comments.length === 0 ? null : (
        <ul className="comment-list">
          {comments.map((comment) => (
            <Entry key={comment.id} comment={comment} editing={editing === comment.id} onEdit={setEditing} send={send} />
          ))}
        </ul>
      )}
      <Writing value="" label="New comment" onSave={(body) => send({ type: 'comment', body })} />
    </section>
  )
}
