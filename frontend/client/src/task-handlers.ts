import type { Author, Command } from '@morgan/protocol'

import { addComment, removeComment, updateComment } from './comments'
import type { Wake } from './mail'
import { addStatus, moveStatus, removeStatus, renameStatus, setPrefix } from './statuses'
import type { Store } from './store'
import { createTask, moveTask, taskFromNote, updateTask } from './tasks'

type Args<C> = C extends { args: infer A } ? A : undefined
type TaskCommand = Extract<Command, { cmd: 'createTask' | 'updateTask' | 'moveTask' | 'createTaskFromNote' | 'addStatus' | 'renameStatus' | 'moveStatus' | 'removeStatus' | 'setPrefix'
  | 'addComment' | 'updateComment' | 'removeComment' }>

/** The in-memory handlers of the taskboard commands, by the Rust core's rules; `of` gives the store when one runs. */
export function taskHandlers(of: () => Store, wake: Wake): { [C in TaskCommand as C['cmd']]: (author: Author, args: Args<C>) => unknown } {
  const writing = (author: Author) => ({ store: of(), author, wake })
  return {
    createTask: (author, args) => createTask(writing(author), args),
    updateTask: (author, args) => updateTask(writing(author), args),
    moveTask: (author, args) => moveTask(of(), author, args),
    createTaskFromNote: (author, args) => taskFromNote(writing(author), args),
    addStatus: (author, args) => addStatus(of(), author, args),
    renameStatus: (author, args) => renameStatus(of(), author, args),
    moveStatus: (author, args) => moveStatus(of(), author, args),
    removeStatus: (author, args) => removeStatus(of(), author, args),
    setPrefix: (author, args) => setPrefix(of(), author, args),
    addComment: (author, args) => addComment(of(), author, args),
    updateComment: (author, args) => updateComment(of(), author, args),
    removeComment: (author, args) => removeComment(of(), author, args),
  }
}
