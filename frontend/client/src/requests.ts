import type { ApprovalRequest, Author, Thread } from '@morgan/protocol'

import { MorganError } from './client'
import type { Writing } from './mail'
import { writeMessage } from './mail'
import { payloadHash } from './sha256'
import type { Store, Stored } from './store'

type StoredRequest = ApprovalRequest & Stored

const DAY = 24 * 60 * 60 * 1000

interface ParkArgs { thread: string; kind: string; target: string; summary: string | null; payload: unknown; ttl: number | null }

function word(value: string, what: string, max: number): string {
  const trimmed = value.trim()
  if (trimmed === '' || [...trimmed].length > max || /\s/.test(trimmed)) throw new MorganError('invalid', `${what} tem de 1 a ${max} caracteres, sem espaços`)
  return trimmed
}

const bare = (id: string, kind: string) => id.replace(`morgan://${kind}/`, '')

function threadOf(store: Store, id: string): Thread & Stored {
  const found = store.get('thread', bare(id, 'thread'))
  if (found == null) throw new MorganError('not_found', `A thread ${id} não existe`)
  return found as Thread & Stored
}

const target = (request: ApprovalRequest) => ({ kind: 'request' as const, id: request.id, board: request.agentId })

/** Parks the exact payload of a write outside Morgan, as the Rust core does. */
export function parkRequest(store: Store, author: Author, args: ParkArgs) {
  const thread = threadOf(store, args.thread)
  const kind = word(args.kind, 'O tipo (kind)', 80)
  const on = word(args.target, 'O alvo (target)', 200)
  if (args.payload == null) throw new MorganError('invalid', 'O payload é um JSON de até 64 KB')
  const id = crypto.randomUUID()
  const at = store.now()
  const request: StoredRequest = {
    id, address: `morgan://request/${id}`, threadId: thread.id, agentId: thread.agentId, kind, target: on,
    summary: args.summary?.trim() || `${kind} on ${on}`, payload: args.payload, hash: payloadHash(args.payload),
    state: 'parked', author, createdAt: at, expiresAt: at + (args.ttl ?? DAY), decidedAt: null, claim: null,
    outcome: null, endedAt: null, archivedAt: null,
  }
  const tx = store.begin(author)
  tx.create(target(request), request)
  return { value: request as ApprovalRequest, change: tx.commit() }
}

/** The person approves the payload they saw, or rejects it; a rejection tells the thread and wakes the agent. */
export function decideRequest({ store, author, wake }: Writing, args: { request: string; approve: boolean; hash: string; note: string | null }) {
  if (author.kind !== 'person') throw new MorganError('invalid', 'Só a pessoa aprova ou rejeita um pedido')
  const old = store.get('request', bare(args.request, 'request')) as StoredRequest | undefined
  if (old == null) throw new MorganError('not_found', `O pedido ${args.request} não existe`)
  if (old.state !== 'parked') throw new MorganError('invalid', `O pedido ${old.address} está ${old.state}`)
  if (old.hash !== args.hash) throw new MorganError('invalid', 'O pedido mudou desde que você o viu: confira o payload de novo')
  const at = store.now()
  const note = args.note?.trim() || null
  const tx = store.begin(author)
  const value = tx.update<StoredRequest>(target(old), args.approve
    ? { state: 'approved', decidedAt: at }
    : { state: 'rejected', decidedAt: at, endedAt: at, outcome: note })
  if (!args.approve) {
    const said = `The person rejected the request ${old.address} (${old.kind} on ${old.target})${note == null ? '.' : `: ${note}`}`
    writeMessage(tx, store, { author, thread: threadOf(store, old.threadId), body: said })
  }
  const change = tx.commit()
  if (!args.approve) wake(old.agentId, old.threadId)
  return { value: value as ApprovalRequest, change }
}
