import type { Morgan } from '@morgan/client'

import type { TaskWrite } from './types'

export type Run = { morgan: Morgan; boardId: string; write: TaskWrite }

type Of<K extends TaskWrite['op']> = Extract<TaskWrite, { op: K }>
type Writers = { [K in TaskWrite['op']]: (morgan: Morgan, boardId: string, write: Of<K>) => Promise<{ change: { id: string } }> }

/** Each write, sent to Morgan. */
const WRITERS: Writers = {
  create: (morgan, boardId, write) => morgan.createTask(boardId, { title: write.title, description: write.description, status: write.status, priority: write.priority }),
  update: (morgan, _boardId, write) => morgan.updateTask(write.id, write.patch),
  move: (morgan, _boardId, write) => morgan.moveTask(write.id, write.status, write.index),
  archive: (morgan, _boardId, write) => morgan.archive(`morgan://task/${write.id}`),
  reply: (morgan, _boardId, write) => morgan.mail.reply(write.agent, write.thread, write.body),
  comment: (morgan, _boardId, write) => morgan.comments.add(write.task, write.body),
  editComment: (morgan, _boardId, write) => morgan.comments.update(write.comment, write.body),
  removeComment: (morgan, _boardId, write) => morgan.comments.remove(write.comment),
  addStatus: (morgan, boardId, write) => morgan.addStatus(boardId, { name: write.name, category: write.category }),
  renameStatus: (morgan, boardId, write) => morgan.renameStatus(boardId, write.status, write.name),
  moveStatus: (morgan, boardId, write) => morgan.moveStatus(boardId, write.status, write.index),
  removeStatus: (morgan, boardId, write) => morgan.removeStatus(boardId, write.status, write.to),
  prefix: (morgan, boardId, write) => morgan.setPrefix(boardId, write.prefix),
}

/** Sends one write and answers its change, for Undo. */
export async function run({ morgan, boardId, write }: Run): Promise<string> {
  const writer = WRITERS[write.op] as (morgan: Morgan, boardId: string, write: TaskWrite) => Promise<{ change: { id: string } }>
  return (await writer(morgan, boardId, write)).change.id
}
