import type {
  Agent, AgentInit, AgentPatch, ApprovalRequest, Command, CommandTest, Message, Thread, ThreadContent, ThreadSummary, Written,
} from '@morgan/protocol'

type Run = <T>(command: Command) => Promise<T>

/** Typed mailbox commands: agents Morgan runs, their threads and messages. */
export class Mailboxes {
  constructor(private readonly run: Run) {}

  listAgents(): Promise<Agent[]> {
    return this.run({ cmd: 'listAgents' })
  }

  createAgent(agent: AgentInit): Promise<Written<Agent>> {
    return this.run({ cmd: 'createAgent', args: { agent } })
  }

  updateAgent(agent: string, patch: AgentPatch): Promise<Written<Agent>> {
    return this.run({ cmd: 'updateAgent', args: { agent, patch } })
  }

  /** Runs the command of these settings once, in the login shell, with a short prompt; nothing is written. */
  testAgent(agent: AgentInit): Promise<CommandTest> {
    return this.run({ cmd: 'testAgent', args: { agent } })
  }

  removeAgent(agent: string): Promise<Written<Agent>> {
    return this.run({ cmd: 'removeAgent', args: { agent } })
  }

  /** The threads of one mailbox, or of all, latest message first. */
  listThreads(agent: string | null = null): Promise<ThreadSummary[]> {
    return this.run({ cmd: 'listThreads', args: { agent } })
  }

  openThread(thread: string): Promise<ThreadContent> {
    return this.run({ cmd: 'openThread', args: { thread } })
  }

  /** A new thread in `agent`'s mailbox. */
  startThread(agent: string, subject: string, body: string): Promise<Written<Message>> {
    return this.run({ cmd: 'postMessage', args: { agent, thread: null, subject, body } })
  }

  reply(agent: string, thread: string, body: string): Promise<Written<Message>> {
    return this.run({ cmd: 'postMessage', args: { agent, thread, subject: null, body } })
  }

  /** A new thread in `agent`'s mailbox carries this one along, with `note` first. */
  forward(thread: string, agent: string, note: string): Promise<Written<Thread>> {
    return this.run({ cmd: 'forwardThread', args: { thread, agent, note } })
  }

  resolve(thread: string, resolved: boolean): Promise<Written<Thread>> {
    return this.run({ cmd: 'resolveThread', args: { thread, resolved } })
  }

  /** The person approves the request whose payload they saw (`hash`), or rejects it with a note. */
  decide(decision: { request: string; approve: boolean; hash: string; note: string | null }): Promise<Written<ApprovalRequest>> {
    return this.run({ cmd: 'decideRequest', args: decision })
  }
}
