import type { Author, Comment, Task } from '@morgan/protocol'

import { MorganError } from './client'
import type { Store, Stored } from './store'

/**
 * Comments on tasks, by the Rust core's rules: Markdown by the person or an agent, oldest first. Only
 * its author edits a comment; the person removes any, an agent only its own. A comment wakes nobody.
 */

type StoredComment = Comment & Stored

const BODY_MAX = 20_000

/** The live comments of a task, oldest first. */
export function commentsOf(store: Store, task: string): Comment[] {
  return store.all<StoredComment>('comment')
    .filter((comment) => comment.taskId === task && comment.archivedAt == null)
    .toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
}

function cleanBody(body: string): string {
  const trimmed = body.trim()
  const count = [...trimmed].length
  if (count === 0 || count > BODY_MAX) throw new MorganError('invalid', `Um comentário tem de 1 a ${BODY_MAX} caracteres`)
  return trimmed
}

const whose = (author: Author) => (author.kind === 'person' ? 'da pessoa' : `de ${author.name}`)

const same = (a: Author, b: Author) => a.kind === b.kind && (a.kind === 'person' || (b.kind === 'agent' && a.name === b.name))

export function addComment(store: Store, author: Author, args: { task: string; body: string }) {
  const body = cleanBody(args.body)
  const task = store.live('task', args.task, 'A tarefa') as Task & Stored
  store.live('board', task.boardId, 'O quadro')
  const id = crypto.randomUUID()
  const comment: StoredComment = {
    id, address: `morgan://comment/${id}`, taskId: task.id, boardId: task.boardId, body, author,
    createdAt: store.now(), editedAt: null, archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create({ kind: 'comment', id, board: task.boardId }, comment)
  return { value: comment as Comment, change: tx.commit() }
}

export function updateComment(store: Store, author: Author, args: { comment: string; body: string }) {
  const body = cleanBody(args.body)
  const old = store.live('comment', args.comment, 'O comentário') as StoredComment
  if (!same(author, old.author)) {
    throw new MorganError('not_author', `not_author: este comentário é ${whose(old.author)}; só quem escreveu um comentário o muda`)
  }
  const tx = store.begin(author)
  const value = tx.update<StoredComment>({ kind: 'comment', id: old.id, board: old.boardId }, { body, editedAt: store.now() })
  return { value: value as Comment, change: tx.commit() }
}

export function removeComment(store: Store, author: Author, args: { comment: string }) {
  const old = store.live('comment', args.comment, 'O comentário') as StoredComment
  if (author.kind === 'agent' && !same(author, old.author)) {
    throw new MorganError('not_author', `not_author: este comentário é ${whose(old.author)}; um agente só remove os comentários que escreveu`)
  }
  const tx = store.begin(author)
  const value = tx.update<StoredComment>({ kind: 'comment', id: old.id, board: old.boardId }, { archivedAt: store.now() })
  return { value: value as Comment, change: tx.commit() }
}
