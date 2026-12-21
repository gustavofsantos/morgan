import type { Agent, Task, ThreadContent } from '@morgan/protocol'

import { Composer } from '../mail/Composer'
import { Bubble } from '../mail/Thread'
import { RunChip } from './marks'
import type { TaskboardEvent } from './types'

interface Props {
  task: Task
  agent: Agent
  thread: ThreadContent | null
  /** Held for Undo: not sent to the agent yet. */
  held: boolean
  send: (event: TaskboardEvent) => void
}

/** The agent's side of a task: where its run stands, the thread with it, and a reply that wakes it. */
export function TaskAgent({ task, agent, thread, held, send }: Props) {
  return (
    <section className="task-agent" aria-label={`${agent.name}'s thread`}>
      <header className="task-agent-head">
        <b>{agent.name}</b><span className="task-agent-box">#{agent.mailbox}</span>
        <span className="grow" />
        {held ? <span className="run queued">Sending…</span> : <RunChip run={task.run} />}
      </header>
      {thread == null ? (
        <p className="task-agent-empty">{held ? 'The task goes to the agent\'s mailbox when Undo is gone.' : 'The thread is not here yet.'}</p>
      ) : (
        <>
          {thread.messages.map((message) => <Bubble key={message.id} message={message} mailbox={thread.mailbox} />)}
          <Composer placeholder={`Reply to ${agent.name}…`} onSend={(body) => send({ type: 'reply', body })} />
        </>
      )}
    </section>
  )
}
