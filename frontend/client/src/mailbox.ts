import type { Author, Command } from '@morgan/protocol'

import { createAgent, listAgents, removeAgent, updateAgent } from './agents'
import { MorganError } from './errors'
import type { Wake } from './mail'
import { forwardThread, listThreads, openThread, postMessage, resolveThread } from './mail'
import { listRequests } from './request-list'
import { decideRequest, parkRequest } from './requests'
import type { Store } from './store'

type Args<C> = C extends { args: infer A } ? A : undefined
type MailCommand = Extract<Command, { cmd: 'listAgents' | 'createAgent' | 'updateAgent' | 'removeAgent' | 'listThreads' | 'openThread' | 'postMessage' | 'forwardThread' | 'resolveThread' | 'parkRequest' | 'decideRequest' | 'listRequests' | 'testAgent' }>

/** The in-memory handlers of the mailbox commands, by the Rust core's rules; `of` gives the store when one runs. */
export function mailboxHandlers(of: () => Store, wake: Wake): { [C in MailCommand as C['cmd']]: (author: Author, args: Args<C>) => unknown } {
  return {
    listAgents: () => listAgents(of()),
    createAgent: (author, args) => createAgent(of(), author, args),
    updateAgent: (author, args) => updateAgent(of(), author, args),
    removeAgent: (author, args) => removeAgent(of(), author, args),
    listThreads: (_author, args) => listThreads(of(), args),
    openThread: (_author, args) => openThread(of(), args),
    postMessage: (author, args) => postMessage({ store: of(), author, wake }, args),
    forwardThread: (author, args) => forwardThread({ store: of(), author, wake }, args),
    resolveThread: (author, args) => resolveThread(of(), author, args),
    parkRequest: (author, args) => parkRequest(of(), author, args),
    decideRequest: (author, args) => decideRequest({ store: of(), author, wake }, args),
    listRequests: (_author, args) => listRequests(of(), args),
    // As in the Rust core: only the daemon has a shell to run an agent's command in.
    testAgent: () => { throw new MorganError('invalid', "Only the daemon runs an agent's command") },
  }
}
