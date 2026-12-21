import type { ApprovalRequest, RequestState } from '@morgan/protocol'

import type { Store, Stored } from './store'

type StoredRequest = ApprovalRequest & Stored

export function listRequests(store: Store, args: { state: RequestState | null; kind: string | null; thread: string | null }): ApprovalRequest[] {
  const kindMatches = (kind: string) => args.kind == null || (args.kind.endsWith('*') ? kind.startsWith(args.kind.slice(0, -1)) : kind === args.kind)
  const thread = args.thread == null ? null : args.thread.replace('morgan://thread/', '')
  return store.all<StoredRequest>('request')
    .filter((request) => (args.state == null || request.state === args.state) && kindMatches(request.kind) && (thread == null || request.threadId === thread))
    .toSorted((a, b) => a.createdAt - b.createdAt)
}

/** A thread's requests, oldest first. */
export const requestsOf = (store: Store, thread: string) => listRequests(store, { state: null, kind: null, thread })
