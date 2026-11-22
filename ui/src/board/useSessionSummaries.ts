import { useActorRef, useSelector } from '@xstate/react'
import { sessionSummaries } from '../session/sessionCore'
import type { BoardViewStore } from './boardView'
import { sessionSummariesMachine } from './sessionSummaries'

/** The title and run state of the sessions on the board, by session id. */
export function useSessionSummaries(view: BoardViewStore) {
  const actor = useActorRef(sessionSummariesMachine, {
    input: {
      read: sessionSummaries,
      sessionIds: () => view.getSnapshot().nodes.flatMap((node) => (node.kind === 'session' ? node.contentId : [])),
      subscribe: view.subscribe,
    },
  })
  return useSelector(actor, (snapshot) => snapshot.context.summaries)
}
