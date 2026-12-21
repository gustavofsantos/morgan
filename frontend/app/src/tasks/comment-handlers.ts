import { queued } from './settings'
import type { TaskboardContext, TaskboardEvent } from './types'

type Ctx = TaskboardContext
type Change = Partial<Ctx>
type Of<T extends TaskboardEvent['type']> = Extract<TaskboardEvent, { type: T }>

/** A comment goes on the open task; an empty one is not written. */
function comment(ctx: Ctx, event: Of<'comment'>): Change {
  const body = event.body.trim()
  if (ctx.open == null || body === '') return {}
  return queued(ctx, { op: 'comment', task: ctx.open, body })
}

function editComment(ctx: Ctx, event: Of<'editComment'>): Change {
  const body = event.body.trim()
  return body === '' ? {} : queued(ctx, { op: 'editComment', comment: event.id, body })
}

/** The steps for a task's comments: each is written, and the board read again to show it. */
export const COMMENT_HANDLERS = {
  comment,
  editComment,
  removeComment: (ctx: Ctx, event: Of<'removeComment'>): Change => queued(ctx, { op: 'removeComment', comment: event.id }),
}
