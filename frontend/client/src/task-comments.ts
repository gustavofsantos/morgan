import type { Comment, Command, Written } from '@morgan/protocol'

type Run = <T>(command: Command) => Promise<T>

/** Typed comment commands: comments on tasks, which wake nobody. */
export class TaskComments {
  constructor(private readonly run: Run) {}

  add(task: string, body: string): Promise<Written<Comment>> {
    return this.run({ cmd: 'addComment', args: { task, body } })
  }

  /** Only its author rewrites a comment. */
  update(comment: string, body: string): Promise<Written<Comment>> {
    return this.run({ cmd: 'updateComment', args: { comment, body } })
  }

  /** The person removes any comment; an agent only its own. */
  remove(comment: string): Promise<Written<Comment>> {
    return this.run({ cmd: 'removeComment', args: { comment } })
  }
}
