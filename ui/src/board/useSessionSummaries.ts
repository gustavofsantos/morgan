import { useActorRef, useSelector } from '@xstate/react'
import { readNodes } from './model'
import { sessionSummaries } from '../session/sessionCore'
import type { BoardReplicas } from './replicas'
import { sessionSummariesMachine } from './sessionSummaries'

/** The title and run state of the sessions on the board, by session id. */
export function useSessionSummaries(replicas: BoardReplicas) {
  const actor = useActorRef(sessionSummariesMachine, {
    input: {
      read: sessionSummaries,
      sessionIds: () => readNodes(replicas.snapshot().doc).flatMap((node) => (node.kind === 'session' ? node.contentId : [])),
      subscribe: replicas.subscribe,
    },
  })
  return useSelector(actor, (snapshot) => snapshot.context.summaries)
}
